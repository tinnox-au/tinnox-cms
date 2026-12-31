/**
 * What the publish window asks by name (CMS-224 step 2b; DEC-63): one tick for a way newly free of
 * steps, or one for a level with more than ten, the emergency places that change or have every way
 * closed, and no publish while nobody could walk to one. The words are in
 * lib/wayfindingConfirms.test.ts, and what counts as each in packages/domain.
 */
import type { WayfindingMapDto } from '@tinnox/contracts';
import { crowdedHall } from '@tinnox/domain/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import type * as Confirms from '../../lib/wayfindingConfirms.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import '../../styles/index.css';
import { PublishMapDialog } from './PublishMapDialog.tsx';
import {
  hallWithPool,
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
/** Whether the version asks more than one request may name. */
const over = vi.hoisted(() => ({ limit: false }));
vi.mock('../../lib/wayfindingConfirms.ts', async (original) => {
  const real = await original<typeof Confirms>();
  const publishAsks: typeof real.publishAsks = (...given) => ({
    ...real.publishAsks(...given),
    tooMany: over.limit,
  });
  return { ...real, publishAsks };
});

const NOW = WID(201);
const DRAFT = wayfindingVersion(2);
const MAP = wayfindingMap(1, { publishedVersionId: NOW });
const COMPARED = { versionId: NOW, publishedAt: '2026-12-18T02:00:00.000Z' };
const NOTHING = { walks: [], walksWithoutRef: 0, connectors: [], emergency: [], closedOff: [] };

const show = (map: WayfindingMapDto = MAP) =>
  render(
    <AuthenticatedProvider session={sessionFor('owner')}>
      <ToastProvider>
        <PublishMapDialog
          map={map}
          target={{ version: DRAFT, checked: null }}
          links={[]}
          zone="Australia/Sydney"
          nowPublishedAt={null}
          lastSeen={COMPARED}
          onClose={vi.fn()}
          onPublished={vi.fn()}
          onStale={vi.fn()}
          onReread={vi.fn()}
        />
      </ToastProvider>
    </AuthenticatedProvider>,
  );
type Screen = Awaited<ReturnType<typeof show>>;
const submit = (screen: Screen) => screen.getByTestId('wayfinding-publish-submit');
const section = (screen: Screen) => screen.getByTestId('wayfinding-publish-confirms');
const tick = (screen: Screen, name: RegExp) => section(screen).getByRole('checkbox', { name });
/** The two answers every publish that changes a way asks for. */
const confirm = async (screen: Screen) => {
  await screen.getByTestId('wayfinding-publish-walked').click();
  await screen.getByTestId('wayfinding-publish-confirm').click();
};
const held = (screen: Screen) =>
  expect.element(submit(screen)).toHaveAttribute('aria-disabled', 'true');
const sent = async (screen: Screen) => {
  await submit(screen).click();
  await expect.poll(() => api.publishWayfindingMap.mock.calls.length).toBe(1);
  return (api.publishWayfindingMap.mock.calls[0]?.[1] as { confirms: unknown }).confirms;
};
/** What visitors have (or had last), and the version to publish. */
const serve = (now: unknown, next: unknown) => {
  api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
    Promise.resolve(version === NOW ? now : next),
  );
};

beforeEach(() => {
  api.listWayfindingApps.mockResolvedValue([]);
  api.listWayfindingClosures.mockResolvedValue({ items: [], startRefs: [] });
  api.publishWayfindingMap.mockResolvedValue(MAP);
});
afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
  over.limit = false;
});

describe('ways newly free of steps', () => {
  it('take a tick each up to ten on a level, with their number on the picture', async () => {
    serve(hallWithPool(), hallWithPool({ stubs: 10 }));
    const screen = await show();
    await expect.element(tick(screen, /^1\. /)).toBeVisible();
    expect(section(screen).getByRole('checkbox').all()).toHaveLength(10);
    const numbers = [...section(screen).element().querySelectorAll('svg text')];
    expect(numbers.map((text) => text.textContent)).toEqual(
      Array.from({ length: 10 }, (_, n) => String(n + 1)),
    );
    await confirm(screen);
    const boxes = section(screen).getByRole('checkbox').all();
    for (const box of boxes) {
      await held(screen);
      await box.click();
    }
    expect(await sent(screen)).toEqual({
      ...NOTHING,
      compared: COMPARED,
      walks: Array.from({ length: 10 }, (_, n) => `stub-${String(n)}`),
    });
  });

  it('take one tick for the level from eleven, each still in the list', async () => {
    serve(hallWithPool(), hallWithPool({ stubs: 11 }));
    const screen = await show();
    const all = tick(screen, /^All 11 of these walks on Ground are free of steps\.$/);
    await expect.element(all).toBeVisible();
    expect(section(screen).getByRole('checkbox').all()).toHaveLength(1);
    expect(section(screen).getByRole('listitem').all()).toHaveLength(11);
    await confirm(screen);
    await held(screen);
    await all.click();
    expect(await sent(screen)).toMatchObject({ walks: { length: 11 } });
  });

  it('are taken back with what visitors see now read again', async () => {
    let fail = true;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      version === NOW && fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(version === NOW ? hallWithPool() : hallWithPool({ stubs: 1 })),
    );
    const screen = await show();
    // Nothing to compare with: everything counts as new.
    const lift = tick(screen, /North lift/);
    await lift.click();
    await tick(screen, /stub|Path near Main entrance/)
      .first()
      .click();
    fail = false;
    await screen.getByRole('button', { name: 'Try again' }).first().click();
    await expect.poll(() => lift.query()).toBeNull();
    await expect.element(tick(screen, /^1\. /)).not.toBeChecked();
  });
});

describe('emergency places', () => {
  it('that change are named, and confirmed one by one', async () => {
    serve(hallWithPool(), hallWithPool({ without: ['west-b'], steps: ['west'] }));
    const screen = await show();
    const pool = tick(screen, /^Pool \(Ground\), Defibrillator \(AED\)/);
    await expect
      .element(section(screen))
      .toMatchTextContent(
        'No defibrillator on this map can be reached from an entrance without steps any more.',
      );
    await confirm(screen);
    await held(screen);
    await pool.click();
    expect(await sent(screen)).toEqual({ ...NOTHING, compared: COMPARED, emergency: ['pool'] });
  });

  it('that nobody could walk to hold the publish, with no tick to give', async () => {
    serve(hallWithPool(), hallWithPool({ without: ['east'] }));
    const screen = await show();
    await expect
      .element(screen.getByTestId('wayfinding-publish-no-way'))
      .toMatchTextContent(
        'Pool (Ground), Defibrillator (AED): Draw the way again, or hide this place.',
      );
    await confirm(screen);
    for (const box of section(screen).getByRole('checkbox').all()) await box.click();
    await held(screen);
    await expect
      .element(submit(screen))
      .toHaveAccessibleDescription('This version cannot be published');
  });

  it('that nobody can say of whether people could walk to it are said to be unchecked', async () => {
    serve(hallWithPool(), crowdedHall());
    const screen = await show();
    await expect
      .element(section(screen))
      .toMatchTextContent(
        'We could not check the ways to 1 emergency place: this version cannot be published',
      );
  });

  it('with every way closed take a tick of their own beside the one for their way', async () => {
    api.listWayfindingClosures.mockResolvedValue({
      items: [
        wayfindingClosure(1, {
          connectorRefs: [],
          pathRefs: ['west'],
          endsAt: '2099-01-09T01:00:00.000Z',
        }),
      ],
      startRefs: [],
    });
    serve(hallWithPool(), hallWithPool({ without: ['west-b'] }));
    const screen = await show();
    const cut = tick(screen, /From this publish until at least 9 Jan 2099/);
    await expect
      .element(section(screen))
      .toMatchTextContent(
        'nobody can walk to the defibrillator “Pool”: every way there is closed.',
      );
    await screen.getByTestId('wayfinding-publish-walked').click();
    await screen.getByTestId('wayfinding-publish-confirm').click();
    await cut.click();
    await expect.element(cut).toBeChecked();
    expect(await sent(screen)).toEqual({ ...NOTHING, compared: COMPARED, closedOff: ['pool'] });
  });
});

// Both ways are closed now, so the publish that takes one of them cuts nobody off. Then a colleague
// opens one of them: now it does.
it.each([
  ['asks for it', 409, 'conflict', [{ path: 'confirms.closedOff', message: '"Pool": closed.' }]],
  ['says to try again', 503, 'service_unavailable', []],
] as const)(
  'reads the closures again when they changed meanwhile and the server %s',
  async (_what, status, code, details) => {
    const closed = [1, 2].map((n) =>
      wayfindingClosure(n, { connectorRefs: [], pathRefs: [n === 1 ? 'west' : 'west-b'] }),
    );
    api.listWayfindingClosures.mockResolvedValue({ items: closed, startRefs: [] });
    api.publishWayfindingMap.mockRejectedValueOnce(
      new ApiRequestError({ status, code, message: 'Not now.', details, fromApi: true }),
    );
    serve(hallWithPool(), hallWithPool({ without: ['west-b'] }));
    const screen = await show();
    // A closure to accept is a box as well.
    const reopen = screen.getByTestId(`wayfinding-publish-reopen-${closed[1]!.id}`);
    await expect.element(submit(screen)).toHaveAccessibleDescription('3 of 3 boxes not ticked');
    await reopen.click();
    await expect.element(submit(screen)).toHaveAccessibleDescription('2 of 3 boxes not ticked');
    await confirm(screen);
    // The way that goes is the longer one, which nobody is sent.
    expect(section(screen).query()).toBeNull();
    api.listWayfindingClosures.mockResolvedValue({ items: closed.slice(0, 1), startRefs: [] });
    await submit(screen).click();
    const cut = tick(screen, /nobody can walk to the defibrillator “Pool”/);
    await expect.element(cut).toBeVisible();
    api.publishWayfindingMap.mockClear();
    await cut.click();
    await confirm(screen);
    expect(await sent(screen)).toEqual({ ...NOTHING, compared: COMPARED, closedOff: ['pool'] });
  },
);

describe('a map that is withdrawn', () => {
  const WITHDRAWN = wayfindingMap(1, { publishedVersionId: null });

  it('is compared with what visitors saw last, and the publish says so', async () => {
    serve(hallWithPool(), hallWithPool());
    const screen = await show(WITHDRAWN);
    await expect.element(screen.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    expect(section(screen).query()).toBeNull();
    await confirm(screen);
    expect(await sent(screen)).toEqual({ ...NOTHING, compared: COMPARED });
  });

  it('counts everything as new when that cannot be read, and reads it again', async () => {
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      version === NOW ? Promise.reject(new Error('offline')) : Promise.resolve(hallWithPool()),
    );
    const screen = await show(WITHDRAWN);
    await expect.element(tick(screen, /North lift/)).toBeVisible();
    await expect
      .element(section(screen))
      .toMatchTextContent('What visitors see could not be read, so it counts as new to them.');
    serve(hallWithPool(), hallWithPool());
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => section(screen).query()).toBeNull();
  });
});

it('holds a publish that asks more than one request may name, and says what to do', async () => {
  serve(hallWithPool(), hallWithPool({ stubs: 3 }));
  for (const holds of [false, true]) {
    over.limit = holds;
    const screen = await show();
    await expect.element(tick(screen, /^3\. /)).toBeVisible();
    for (const box of section(screen).getByRole('checkbox').all()) await box.click();
    await confirm(screen);
    if (holds) {
      await held(screen);
      await expect
        .element(submit(screen))
        .toHaveAccessibleDescription('This version cannot be published');
    } else await expect.element(submit(screen)).not.toHaveAttribute('aria-disabled', 'true');
    const said = section(screen).getByText('This is more than one publish can confirm');
    if (holds) await expect.element(said).toBeVisible();
    else expect(said.query()).toBeNull();
    await screen.unmount();
  }
});

it('says at the button how many boxes are empty', async () => {
  serve(hallWithPool(), hallWithPool({ stubs: 2 }));
  const screen = await show();
  const says = (text: string) => expect.element(submit(screen)).toHaveAccessibleDescription(text);
  await says('4 of 4 boxes not ticked');
  await tick(screen, /^1\. /).click();
  await confirm(screen);
  await says('1 of 4 boxes not ticked');
  await tick(screen, /^2\. /).click();
  await expect.element(submit(screen)).not.toHaveAttribute('aria-describedby');
  expect(screen.getByTestId('wayfinding-publish-empty').query()).toBeNull();
});

it('draws the number of a walk along an edge whole, on a phone', async () => {
  const [width, height] = [innerWidth, innerHeight];
  await page.viewport(320, 700);
  const next = hallWithPool({ stubs: 10 }) as unknown as Record<
    'levels' | 'paths',
    { features: { geometry: { coordinates: unknown }; properties: { ref: string } }[] }
  >;
  const ring = (next.levels.features[0]!.geometry.coordinates as [number, number][][])[0]!;
  const [west, north] = [Math.min(...ring.map(([x]) => x)), Math.max(...ring.map(([, y]) => y))];
  const lay = (ref: string, coordinates: [number, number][]) => {
    next.paths.features.find(({ properties }) => properties.ref === ref)!.geometry.coordinates =
      coordinates;
  };
  // The first along the upper edge, and the tenth, of two digits, along the left one.
  lay('stub-0', [
    [west + 0.0004, north],
    [west + 0.0006, north],
  ]);
  lay('stub-9', [
    [west, north - 0.0003],
    [west, north - 0.0005],
  ]);
  serve(hallWithPool(), next);
  const screen = await show();
  await expect.element(tick(screen, /^10\. /)).toBeVisible();
  const svg = section(screen).element().querySelector<SVGSVGElement>('.tx-wf-closure-picture')!;
  const { x: left, y: top } = svg.viewBox.baseVal;
  const numbers = [...svg.querySelectorAll('text')];
  const at = (n: string) => numbers.find(({ textContent }) => textContent === n)!;
  const { fontSize, strokeWidth } = getComputedStyle(numbers[0]!);
  const halo = parseFloat(strokeWidth) / 2;
  // A digit is less than three quarters of the letter size high.
  expect(at('1').y.baseVal[0]!.value - 0.75 * parseFloat(fontSize) - halo).toBeGreaterThan(top);
  expect(at('10').getBBox().x - halo).toBeGreaterThan(left);
  await page.viewport(width, height);
});

it('draws numbers that can be read on a phone', async () => {
  const [width, height] = [innerWidth, innerHeight];
  await page.viewport(320, 700);
  serve(hallWithPool(), hallWithPool({ stubs: 2 }));
  const screen = await show();
  await expect.element(tick(screen, /^1\. /)).toBeVisible();
  const svg = section(screen).element().querySelector<SVGSVGElement>('.tx-wf-closure-picture')!;
  const size = parseFloat(getComputedStyle(svg.querySelector('text')!).fontSize);
  // CI has a scrollbar of 15 px that a Mac has not: the picture, and so the number, is smaller there.
  expect(size * svg.getScreenCTM()!.a).toBeGreaterThan(11);
  await page.viewport(width, height);
});

it('lists what a refusal names', async () => {
  serve(hallWithPool(), hallWithPool());
  api.publishWayfindingMap.mockRejectedValue(
    new ApiRequestError({
      status: 409,
      code: 'conflict',
      message: '1 emergency place changes, or a way to it does, and is not confirmed.',
      details: [
        { path: 'confirms.emergency', message: '"Pool": it changes, or a way to it does.' },
      ],
      fromApi: true,
    }),
  );
  const screen = await show();
  await screen.getByTestId('wayfinding-publish-confirm').click();
  await submit(screen).click();
  await expect
    .element(screen.getByTestId('wayfinding-publish-unconfirmed'))
    .toMatchTextContent('"Pool": it changes, or a way to it does.');
});

/**
 * The place editor of a wayfinding map (docs/wayfinding-plan.md, step 5.1 and section 14.43), as a
 * member uses it: find a place, change it in the fields, by the keyboard or on the picture, see
 * every change and what it does to others, and save, also when somebody else saved first.
 */
import type { WayfindingVersionDto } from '@tinnox/contracts';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../a11y.test-support.ts';
import { ApiRequestError } from '../../api/client.ts';
import { wayfindingApp } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ShellContext, type ShellContextValue } from '../../shell/ShellContext.ts';
import '../../styles/index.css';
import { ToastProvider } from '../../ui/index.ts';
import {
  inventedMap,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './wayfinding.test-support.ts';
import { WayfindingPlacesPage } from './WayfindingPlacesPage.tsx';

const api = vi.hoisted(() => ({
  getWayfindingMap: vi.fn(),
  getWayfindingVersionDocument: vi.fn(),
  listWayfindingVersions: vi.fn(),
  listWayfindingLinks: vi.fn(),
  listWayfindingApps: vi.fn(),
  importWayfindingVersion: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../../shell/AccountMenu.tsx', () => ({ AccountMenu: () => null }));

const SHELL: ShellContextValue = {
  drawerMode: false,
  navOpen: false,
  openNav: () => undefined,
  signOut: { busy: false, error: null, start: () => undefined, dismissError: () => undefined },
  announcePage: () => undefined,
};

interface Yard {
  places: {
    features: { geometry: { coordinates: number[] }; properties: Record<string, unknown> }[];
  };
}
/** The invented yard with some of its places' members changed, by reference. */
function yard(changes: Record<string, Record<string, unknown>> = {}) {
  const map = inventedMap() as unknown as Yard;
  for (const { properties } of map.places.features) {
    Object.assign(properties, changes[String(properties['ref'])]);
  }
  return map;
}

const DRAFT = wayfindingVersion(2, { importedAt: '2026-12-19T03:00:00.000Z' });
const PUBLISHED = wayfindingVersion(1, { status: 'published' });

/** What the server holds: each version's document by its id. */
function serve(held: readonly (readonly [WayfindingVersionDto, unknown])[]) {
  const documents = new Map(held.map(([version, document]) => [version.id, document]));
  api.listWayfindingVersions.mockResolvedValue(held.map(([version]) => version));
  api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
    Promise.resolve(documents.get(id)),
  );
}

function Landed() {
  return <p>Landed on {useLocation().pathname}</p>;
}

async function open(on = true) {
  api.getWayfindingMap.mockResolvedValue(wayfindingMap(1));
  if (api.listWayfindingLinks.getMockImplementation() === undefined) {
    api.listWayfindingLinks.mockResolvedValue([]);
  }
  if (api.listWayfindingApps.getMockImplementation() === undefined) {
    api.listWayfindingApps.mockResolvedValue([]);
  }
  const router = createMemoryRouter(
    [
      { path: '/apps/wayfinding/:id/places', element: <WayfindingPlacesPage /> },
      { path: '*', element: <Landed /> },
    ],
    { initialEntries: [`/apps/wayfinding/${WID(101)}/places`] },
  );
  return render(
    <AuthenticatedProvider
      session={sessionFor('editor', {
        features: { webPages: false, wayfinding: on, directory: true },
      })}
    >
      <ToastProvider>
        <ShellContext value={SHELL}>
          <RouterProvider router={router} />
        </ShellContext>
      </ToastProvider>
    </AuthenticatedProvider>,
  );
}
type Screen = Awaited<ReturnType<typeof open>>;

const choose = (screen: Screen, name: RegExp) =>
  screen.getByTestId('places-list').getByRole('button', { name }).click();
const textOf = (locator: Locator) => () => locator.query()?.textContent ?? '';
/** The place `ref` of the document the last save sent. */
const sent = (ref: string) => {
  const [mapId, checked, versionsSeen] = api.importWayfindingVersion.mock.lastCall as [
    string,
    { map: Yard },
    number,
  ];
  const place = checked.map.places.features.find(({ properties }) => properties['ref'] === ref);
  return { mapId, versionsSeen, place };
};
const refused = (code: 'stale' | 'network_error') =>
  new ApiRequestError({
    status: code === 'stale' ? 409 : 0,
    code,
    message: 'Another version of this map was added after you opened it. Nothing was saved.',
    fromApi: code === 'stale',
  });

/** Drags the mark of `ref` by a number of CSS px, as a mouse does. */
function drag(screen: Screen, ref: string, dx: number, dy: number) {
  const picture = screen.getByTestId('places-picture').element();
  const mark = picture.querySelector(`[data-ref="${ref}"] .tx-places-picture__mark`);
  if (mark === null) throw new Error(`no mark for ${ref}`);
  const box = mark.getBoundingClientRect();
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  // The browser refuses to capture a pointer that was never really pressed.
  vi.spyOn(picture as SVGSVGElement, 'setPointerCapture').mockImplementation(() => undefined);
  const fire = (type: string, clientX: number, clientY: number) =>
    picture.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'mouse',
        button: 0,
        clientX,
        clientY,
      }),
    );
  fire('pointerdown', x, y);
  fire('pointermove', x + dx / 2, y + dy / 2);
  fire('pointermove', x + dx, y + dy);
  fire('pointerup', x + dx, y + dy);
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('changing a place', () => {
  usePortalDocument();

  it('finds a place, changes its name and hours, lists both, and saves them as a new version', async () => {
    serve([
      [DRAFT, yard()],
      [PUBLISHED, yard()],
    ]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await screen.getByTestId('places-search').fill('information');
    await expect.element(screen.getByTestId('places-found')).toHaveTextContent('1 place');
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    await screen.getByTestId('place-hours').fill('Mon to Fri 9 am to 5 pm');
    // Found by its old name too: a renamed place does not vanish from a search.
    await screen.getByTestId('places-search').fill('visitor kiosk');
    await expect.element(screen.getByRole('button', { name: /Help desk/ })).toBeVisible();

    const changes = screen.getByTestId('places-changes');
    await expect.poll(textOf(changes)).toContain('Name: Visitor kiosk → Help desk');
    expect(textOf(changes)()).toContain('Opening hours: none → Mon to Fri 9 am to 5 pm');
    await expect
      .element(screen.getByTestId('places-save-state'))
      .toHaveTextContent('Unsaved changes');
    await expect
      .element(screen.getByText('The map checker found nothing against these changes.'))
      .toBeVisible();
    await expectAccessible('page wayfinding places, with changes');

    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(`Landed on /apps/wayfinding/${WID(101)}`)).toBeVisible();
    // The whole document, on the number of versions the page saw; the reference as it was.
    expect(sent('kiosk')).toMatchObject({
      mapId: WID(101),
      versionsSeen: 2,
      place: { properties: { ref: 'kiosk', name: 'Help desk', hours: 'Mon to Fri 9 am to 5 pm' } },
    });
    expect(sent('plant').place?.properties['audience']).toBe('hidden');
  });

  it('undoes each change on its own', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Front gate/);
    await screen.getByTestId('place-name').fill('North gate');
    await screen.getByTestId('place-code').fill('G1');
    await screen.getByRole('button', { name: 'Undo name of Front gate' }).click();
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Front gate');
    await expect.element(screen.getByTestId('place-code')).toHaveValue('G1');
    await screen.getByRole('button', { name: 'Undo code of Front gate' }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it('says at the field what a map may not have, and sends nothing', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('');
    await expect.element(screen.getByTestId('place-name')).toHaveAttribute('aria-invalid', 'true');
    await expect.element(screen.getByTestId('places-refusals')).toBeVisible();
    await screen.getByTestId('places-save').click({ force: true });
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('shows a name of the map as text, in the list and on the picture', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    serve([[DRAFT, yard({ kiosk: { name: hostile } })]]);
    const screen = await open();
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain(hostile);
    // The chosen place always has its name on the picture; the others while there is room.
    await choose(screen, /onerror/);
    await expect.poll(textOf(screen.getByTestId('places-picture'))).toContain(hostile);
    expect(screen.container.querySelector('img')).toBeNull();
  });
});

describe('moving a place', () => {
  usePortalDocument();

  it('by the keyboard, in half metres from where the version has it', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await userEvent.type(screen.getByTestId('place-east'), '{ArrowDown}{ArrowDown}');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('-1');
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toContain('Position: moved 1.0 m west');
  });

  it('says at the position that a typed move would leave the paths or the level', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-north').fill('900');
    await expect
      .poll(textOf(screen.getByTestId('places-refusals')))
      .toContain('would be outside Ground');
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it('by dragging it on the picture, and puts it back with the reason when it may not stand there', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    drag(screen, 'kiosk', -20, 0);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Visitor kiosk');
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toMatch(/Position: moved \d+\.\d m west/);
    const moved = textOf(screen.getByTestId('places-changes'))();

    drag(screen, 'kiosk', 0, -600);
    await expect
      .poll(textOf(screen.getByTestId('places-move-refused')))
      .toMatch(/^Not moved\. “Visitor kiosk” would be outside Ground/);
    expect(textOf(screen.getByTestId('places-changes'))()).toBe(moved);
  });
});

describe('what a change does to others', () => {
  usePortalDocument();

  it('names the screens’ app and the link that stand on a place that is hidden', async () => {
    serve([[DRAFT, yard()]]);
    api.listWayfindingApps.mockResolvedValue([
      wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'kiosk' }),
    ]);
    api.listWayfindingLinks.mockResolvedValue([
      wayfindingLink(1, { label: 'Entrance sign', startRef: 'kiosk' }),
    ]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByRole('radio', { name: 'Hidden' }).click({ force: true });
    const warnings = textOf(screen.getByTestId('places-warning'));
    await expect.poll(warnings).toContain('“Foyer map” stands at “Visitor kiosk”');
    expect(warnings()).toContain('“Entrance sign” starts at “Visitor kiosk”');
    await expectAccessible('page wayfinding places, with warnings');
  });

  it('says plainly that a hidden place becomes public', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Plant room/);
    await screen.getByRole('radio', { name: 'Visitors' }).click({ force: true });
    // It stands on a hidden path, so visitors would get no route to it.
    await expect.poll(textOf(screen.getByTestId('places-refusals'))).toContain('hidden path');
    await screen.getByTestId('place-east').fill('-33');
    await expect
      .poll(textOf(screen.getByTestId('places-public')))
      .toContain('Visitors will see “Plant room” (Ground) once this version is published.');
  });
});

describe('two members at once', () => {
  usePortalDocument();

  it('keeps the changes when another version came first, puts them on it, and says what they replace', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    await screen.getByTestId('place-code').fill('K1');
    await screen.getByTestId('places-save').click();
    await expect
      .element(screen.getByText('Another version of this map was added after you opened it'))
      .toBeVisible();
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Help desk');

    // The other member named the kiosk too, and gave the gate a code.
    const theirs = wayfindingVersion(4, { importedAt: '2026-12-20T03:00:00.000Z' });
    serve([
      [theirs, yard({ kiosk: { name: 'Welcome point' }, 'front-gate': { code: 'G9' } })],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    const changes = textOf(screen.getByTestId('places-changes'));
    await expect.poll(changes).toContain('Name: Welcome point → Help desk');
    expect(screen.getByTestId('places-replaces').elements()).toHaveLength(1);
    await expect
      .element(screen.getByText('Another version of this map was added after you opened it'))
      .not.toBeInTheDocument();

    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    // On their version: their code is kept, and the number of versions is the one seen now.
    expect(sent('front-gate')).toMatchObject({
      versionsSeen: 2,
      place: { properties: { code: 'G9' } },
    });
    expect(sent('kiosk').place?.properties).toMatchObject({ name: 'Help desk', code: 'K1' });
  });

  it('finds a save whose answer was lost, and holds the changes as saved', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    const mine = wayfindingVersion(4, { importedAt: '2026-12-20T03:00:00.000Z' });
    api.importWayfindingVersion.mockImplementation(() => {
      serve([
        [mine, yard({ kiosk: { name: 'Help desk' } })],
        [DRAFT, yard()],
      ]);
      return Promise.reject(refused('network_error'));
    });
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText('The save could not be confirmed')).toBeVisible();
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });
});

describe('the version it starts from', () => {
  usePortalDocument();

  it('is the waiting draft, and the member may choose what visitors see instead', async () => {
    serve([
      [DRAFT, yard({ kiosk: { name: 'Half-done kiosk' } })],
      [PUBLISHED, yard()],
    ]);
    const screen = await open();
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('Half-done kiosk');
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('Visitor kiosk');
  });

  it('says that a map with every version used can take no more', async () => {
    const versions = Array.from({ length: 50 }, (_, n) => wayfindingVersion(100 - n));
    serve(versions.map((version) => [version, yard()] as const));
    const screen = await open();
    await expect.element(screen.getByTestId('places-full')).toBeVisible();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
  });

  it('has nothing to edit without a version, or while wayfinding is off', async () => {
    serve([]);
    const none = await open();
    await expect.poll(textOf(none.getByTestId('places-nothing'))).toContain('has no version yet');
    await none.unmount();
    serve([[DRAFT, yard()]]);
    const off = await open(false);
    await expect.poll(textOf(off.getByTestId('places-nothing'))).toContain('not switched on');
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
  });
});

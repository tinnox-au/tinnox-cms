/**
 * The place editor of a wayfinding map (docs/wayfinding-plan.md, step 5.1 and section 14.43), as a
 * member uses it: find a place, change it in the fields, by the keyboard or on the picture, see
 * every change and what it does to others, and save, also when somebody else saved first.
 */
import {
  HEADERS,
  WAYFINDING_V2_AREA_KINDS,
  WayfindingMapV2Schema,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { applyWayfindingPlaceEdits, wayfindingMapMetres } from '@tinnox/domain';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page as browserPage, userEvent, type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import {
  emulateColorScheme,
  expectAccessible,
  usePortalDocument,
} from '../../a11y.test-support.ts';
import { ApiRequestError, createApiClient } from '../../api/client.ts';
import { createEndpoints } from '../../api/endpoints.ts';
import { contrastRatio, parseColour } from '../../lib/contrast.ts';
import { wayfindingApp } from '../../lib/mediaLibrary.test-support.ts';
import { editsOf, readPlaceText } from '../../lib/placeList.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { ACTIVE_LICENCE, LOCKED_LICENCE, sessionFor } from '../../session/session.test-support.tsx';
import { ShellContext, type ShellContextValue } from '../../shell/ShellContext.ts';
import '../../styles/index.css';
import { checkForEditing } from '../../lib/wayfinding.ts';
import { draftChecker, outlineChecker } from '../../lib/wayfindingDrawing.ts';
import { checkDraft, findingsOf } from '../../lib/wayfindingPlaces.ts';
import { touch, withTouch } from '../../touchScreen.test-support.ts';
import { ToastProvider } from '../../ui/index.ts';
import {
  inventedHall,
  inventedMap,
  withRoom,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './wayfinding.test-support.ts';
import { MapFindings } from './MapFindings.tsx';
import { RoomDialog } from './RoomDialog.tsx';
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
// As it is, and counted.
vi.mock('../../lib/wayfindingPlaces.ts', { spy: true });
vi.mock('../../lib/wayfindingDrawing.ts', { spy: true });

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

async function open(on = true, licence = ACTIVE_LICENCE) {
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
  const page = (wayfinding: boolean, held = licence, role: 'editor' | 'viewer' = 'editor') => (
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: false,
          wayfinding,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
        licence: held,
      })}
    >
      <ToastProvider>
        <ShellContext value={SHELL}>
          <RouterProvider router={router} />
        </ShellContext>
      </ToastProvider>
    </AuthenticatedProvider>
  );
  const screen = await render(page(on));
  return Object.assign(screen, {
    switched: (to: boolean) => screen.rerender(page(to)),
    renewed: () => screen.rerender(page(on, ACTIVE_LICENCE)),
    asViewer: () => screen.rerender(page(on, ACTIVE_LICENCE, 'viewer')),
  });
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

interface Drag {
  readonly pointerType?: 'mouse' | 'touch';
  /** How the press ends: let go, taken away by the browser, or not yet. */
  readonly ends?: 'pointerup' | 'pointercancel' | 'pointermove';
}
/** Drags the mark of `ref` by a number of CSS px, as a mouse does unless said otherwise. */
function drag(
  screen: Screen,
  ref: string,
  dx: number,
  dy: number,
  { pointerType = 'mouse', ends = 'pointerup' }: Drag = {},
) {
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
        pointerType,
        button: 0,
        clientX,
        clientY,
      }),
    );
  fire('pointerdown', x, y);
  fire('pointermove', x + dx / 2, y + dy / 2);
  fire('pointermove', x + dx, y + dy);
  fire(ends, x + dx, y + dy);
}
/** What has the keyboard's focus: its test id, or its name for a button without one. */
const focused = () => {
  const at = document.activeElement;
  return at === document.body ? 'the page' : (at?.getAttribute('data-testid') ?? at?.textContent);
};

/** Until the question about rooms takes an answer: it holds each press just after it opens. */
const held = () => new Promise((done) => setTimeout(done, 600));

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

  it('undoes them all at once, and keeps the keyboard’s place after either', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Front gate/);
    await screen.getByTestId('place-name').fill('North gate');
    await screen.getByTestId('place-code').fill('G1');
    await screen.getByTestId('place-hours').fill('Always');
    await screen.getByRole('button', { name: 'Undo code of Front gate' }).click();
    await expect.poll(focused).toBe('places-draft');
    await screen.getByRole('button', { name: 'Undo all' }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Front gate');
    await expect.poll(focused).toBe('places-draft');
  });

  it('checks the map once the typing pauses, not at each key, and saves only what was checked', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Front gate/);
    const name = screen.getByTestId('place-name').element() as HTMLInputElement;
    const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    const type = (typed: string) => {
      value?.set?.call(name, typed);
      name.dispatchEvent(new Event('input', { bubbles: true }));
    };
    vi.mocked(checkDraft).mockClear();
    ['N', 'No', 'Nor', 'Nort', 'North'].forEach(type);
    await expect.poll(textOf(screen.getByTestId('places-changes'))).toContain('→ North');
    await expect.element(screen.getByTestId('places-checks')).toBeVisible();
    expect(checkDraft).toHaveBeenCalledOnce();
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    // One more key and Save before the pause: nothing is sent that was not checked.
    type('Northern');
    await Promise.resolve();
    (screen.getByTestId('places-save').element() as HTMLElement).click();
    await expect.poll(() => vi.mocked(checkDraft).mock.calls.length).toBe(2);
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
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

  it('keeps the chosen row readable in dark', async () => {
    serve([[DRAFT, yard()]]);
    usePortalDocument();
    await emulateColorScheme('dark');
    try {
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await expect
        .element(screen.getByRole('button', { name: /Visitor kiosk/ }))
        .toHaveAttribute('aria-pressed', 'true');
      await expectAccessible('wayfinding places, a place chosen (dark)');
    } finally {
      await emulateColorScheme(null);
    }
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

  it('leaves a half-typed number as it is typed, and shows the place’s own once focus leaves', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    const east = screen.getByTestId('place-east');
    // The number keys of an iPhone have no minus.
    for (const way of ['place-east', 'place-north']) {
      await expect.element(screen.getByTestId(way)).toHaveAttribute('inputmode', 'text');
    }
    await east.fill('-');
    await expect.element(east).toHaveValue('-');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await east.fill('-1.');
    await expect.element(east).toHaveValue('-1.');
    await screen.getByTestId('place-north').click();
    await expect.element(east).toHaveValue('-1');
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

  it('by a finger only when the place is selected already: another one is the page scrolling', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    drag(screen, 'kiosk', -20, 0, { pointerType: 'touch' });
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await choose(screen, /Visitor kiosk/);
    drag(screen, 'kiosk', -20, 0, { pointerType: 'touch' });
    await expect.poll(textOf(screen.getByTestId('places-changes'))).toContain('Position: moved');
  });

  it('by a real finger, and the page does not scroll under it', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await withTouch(async () => {
      const [x, y] = markAt(screen, 'kiosk');
      const before = window.scrollY;
      await touch([x, y], [x - 10, y - 10], [x - 20, y - 20], [x - 30, y - 20]);
      await expect
        .poll(textOf(screen.getByTestId('places-changes')))
        .toMatch(/Position: moved \d+\.\d m north-west/);
      expect(window.scrollY).toBe(before);
    });
  });

  it('keeps nothing of a drag the browser took away', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    drag(screen, 'kiosk', -20, 0, { ends: 'pointercancel' });
    // It was selected as the drag began, and is drawn where it was.
    await expect.element(screen.getByTestId('place-east')).toHaveValue('0');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('places-picture')).not.toHaveAttribute('data-dragging');
  });

  it('not while a save is on its way', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockReturnValue(new Promise(() => undefined));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-code').fill('K1');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('place-editor')).toHaveAttribute('aria-busy', 'true');
    // Held, it does not even follow the pointer; let go, it has not moved.
    drag(screen, 'kiosk', -20, 0, { ends: 'pointermove' });
    // A move is drawn at the next frame: look after it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(screen.getByTestId('places-picture')).not.toHaveAttribute('data-dragging');
    drag(screen, 'kiosk', -20, 0);
    await expect.element(screen.getByTestId('place-east')).toHaveValue('0');
    expect(textOf(screen.getByTestId('places-changes'))()).not.toContain('Position');
  });
});

/** Where the mark of `ref` is drawn, in sight: its middle, in CSS px of the frame. */
const markAt = (screen: Screen, ref: string): readonly [number, number] => {
  const picture = screen.getByTestId('places-picture').element();
  const mark = picture.querySelector(`[data-ref="${ref}"] .tx-places-picture__mark`);
  if (mark === null) throw new Error(`no mark for ${ref}`);
  mark.scrollIntoView({ block: 'center' });
  const box = mark.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
};
/** Clicks the picture with the mouse this many CSS px from the mark of `ref`. */
const press = async (screen: Screen, ref: string, dx: number, dy: number) => {
  const picture = screen.getByTestId('places-picture');
  const [x, y] = markAt(screen, ref);
  const { left, top } = picture.element().getBoundingClientRect();
  await picture.click({ position: { x: x + dx - left, y: y + dy - top } });
};
/** The places of the document the last save sent that the yard has not. */
const addedPlaces = () => {
  const [, checked] = api.importWayfindingVersion.mock.lastCall as [string, { map: Yard }];
  return checked.map.places.features.filter(
    ({ properties }) => !['front-gate', 'kiosk', 'plant'].includes(String(properties['ref'])),
  );
};

describe('adding a place', () => {
  usePortalDocument();

  it('by a click on the picture: one change, hidden until the member says otherwise, saved as a new draft', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await expect.element(screen.getByTestId('places-adding')).toBeVisible();
    await expectAccessible('wayfinding places, adding a place');
    await press(screen, 'kiosk', -40, 0);
    // Straight to its name.
    await expect.poll(focused).toBe('place-name');
    await expect.element(screen.getByTestId('places-adding')).not.toBeInTheDocument();
    await expect.element(screen.getByRole('radio', { name: 'Hidden' })).toBeChecked();
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');

    await userEvent.type(screen.getByTestId('place-name'), 'Koto Sushi');
    await screen.getByTestId('place-kind').selectOptions('Food');
    await screen.getByTestId('place-code').fill('G.12');
    await screen.getByTestId('place-category').selectOptions('Food and drink');
    await screen.getByTestId('place-hours').fill('Daily');
    const changes = screen.getByTestId('places-changes');
    await expect
      .poll(textOf(changes))
      .toContain('Koto Sushi (Ground). New place: Food, code G.12, Hidden');
    expect(changes.getByRole('listitem').elements()).toHaveLength(1);
    await expect.element(screen.getByRole('button', { name: /Koto Sushi.*New$/ })).toBeVisible();
    // Nobody sees it yet, so nothing is said of visitors.
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    expect(screen.getByTestId('places-public').query()).toBeNull();
    await expectAccessible('wayfinding places, a place added');

    await screen.getByRole('radio', { name: 'Visitors' }).click({ force: true });
    await expect
      .poll(textOf(screen.getByTestId('places-public')))
      .toContain('Visitors will see “Koto Sushi” (Ground) once this version is published.');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(addedPlaces()).toMatchObject([
      {
        properties: {
          ref: expect.stringMatching(/^place-[0-9a-f-]{36}$/) as string,
          level: 'ground',
          name: 'Koto Sushi',
          kind: 'food',
          code: 'G.12',
          category: 'food',
          hours: 'Daily',
          audience: 'public',
        },
      },
    ]);
  });

  it('by the keyboard: where the chosen place stands, then by metres from there', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await screen.getByTestId('places-search').fill('kiosk');
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('places-add').click();
    await expect.poll(focused).toBe('places-adding');
    await userEvent.tab();
    await expect.poll(focused).toBe('places-put');
    await expect
      .element(screen.getByTestId('places-put'))
      .toHaveTextContent('Put it at “Visitor kiosk”');
    await screen.getByTestId('places-put').click();
    await expect.poll(focused).toBe('place-name');
    await userEvent.type(screen.getByTestId('place-name'), 'Koto');
    // The search is cleared, or the new place would not be in the list.
    await expect.element(screen.getByTestId('places-found')).toHaveTextContent('4 places');
    await userEvent.type(screen.getByTestId('place-east'), '{ArrowDown}{ArrowDown}');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('-1');
    // Its place in the metre fields holds when another one is looked at meanwhile.
    await choose(screen, /Front gate/);
    await choose(screen, /Koto/);
    await expect.element(screen.getByTestId('place-east')).toHaveValue('-1');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    const [lon] = addedPlaces()[0]?.geometry.coordinates ?? [];
    expect(lon).toBeCloseTo(135.00029 - 1 / 96_400, 6);
  });

  it('by the keyboard with no place chosen: on a path of the level', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await expect
      .element(screen.getByTestId('places-put'))
      .toHaveTextContent('Put it on a path of this level');
    await screen.getByTestId('places-put').click();
    await screen.getByTestId('place-name').fill('Koto');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
  });

  it('says at once where it cannot stand, adds nothing, and waits for another click', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    // In the margin over the level's outline.
    await screen.getByTestId('places-picture').click({ position: { x: 100, y: 3 } });
    await expect
      .poll(textOf(screen.getByTestId('places-move-refused')))
      .toMatch(/^Not added\. “New place” would be/);
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    // On the mark of another place: the click still means the new one. A finger can do it too.
    await withTouch(() => touch(markAt(screen, 'kiosk')));
    await expect.poll(focused).toBe('place-name');
    await expect.element(screen.getByTestId('place-name')).toHaveValue('');
    await expect.poll(textOf(screen.getByTestId('places-move-refused'))).toBe('');
    // Dragged off its level, still without a name: put back, with the reason.
    const ref = screen.getByTestId('places-list').getByRole('button', { name: /No name/ });
    drag(screen, ref.element().getAttribute('data-ref') ?? '', 0, -600);
    await expect
      .poll(textOf(screen.getByTestId('places-move-refused')))
      .toMatch(/^Not moved\. “New place” would be outside Ground/);
    // Typed there, it is said at the field.
    await screen.getByTestId('place-north').fill('900');
    await expect
      .poll(textOf(screen.getByRole('group', { name: 'Position' })))
      .toContain('would be outside Ground');
  });

  it('by a tap of a finger, and the keyboard’s focus stays in its name', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await withTouch(async () => {
      const [x, y] = markAt(screen, 'kiosk');
      await touch([x - 40, y]);
      await expect.element(screen.getByTestId('place-name')).toBeVisible();
      // The browser sends a mouse press and a click after a tap: past them, the focus is still here.
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(focused()).toBe('place-name');
    });
    expect(screen.getByTestId('places-changes').getByRole('listitem').elements()).toHaveLength(1);
  });

  it('not by a finger that scrolls the page, nor by a mouse that moves the picture', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    // From the chosen place, which the finger would move when no place is being added.
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('places-add').click();
    await withTouch(async () => {
      const [x, y] = markAt(screen, 'kiosk');
      const before = window.scrollY;
      await touch([x, y], [x, y - 30], [x, y - 60], [x, y - 90]);
      await expect.poll(() => window.scrollY).toBeGreaterThan(before);
    });
    const picture = screen.getByTestId('places-picture');
    markAt(screen, 'kiosk');
    await userEvent.dragAndDrop(picture, picture, {
      sourcePosition: { x: 100, y: 100 },
      targetPosition: { x: 160, y: 130 },
    });
    await expect.element(screen.getByTestId('places-adding')).toBeVisible();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('by the keyboard also where the paths reach past the outline of the level', async () => {
    const map = yard() as unknown as {
      paths: { features: { geometry: { coordinates: number[][] } }[] };
    };
    const path = map.paths.features[0]?.geometry.coordinates;
    path?.splice(0, 1, [134.999, -30]);
    serve([[DRAFT, map]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await screen.getByTestId('places-put').click();
    await expect.poll(focused).toBe('place-name');
    await screen.unmount();

    // No end of the path is on the level: the list and the picture still say where.
    path?.splice(1, 1, [135.0015, -30]);
    map.paths.features.splice(1, 1);
    serve([
      [wayfindingVersion(4), map],
      [DRAFT, yard()],
    ]);
    const other = await open();
    await other.getByTestId('places-add').click();
    await expect
      .poll(textOf(other.getByTestId('places-adding')))
      .toContain('Without a mouse: choose a place of this level in the list first');
    expect(other.getByTestId('places-put').query()).toBeNull();
    await choose(other, /Visitor kiosk/);
    await other.getByTestId('places-put').click();
    await expect.poll(focused).toBe('place-name');
  });

  it('offers no defibrillator, first aid or assembly point, and says why', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await press(screen, 'kiosk', -40, 0);
    const kinds = () =>
      [...(screen.getByTestId('place-kind').element() as HTMLSelectElement).options].map(
        ({ value }) => value,
      );
    await expect.element(screen.getByTestId('place-kind')).toBeVisible();
    expect(kinds()).toHaveLength(20);
    for (const kind of ['aed', 'first_aid', 'assembly_point']) expect(kinds()).not.toContain(kind);
    await expect
      .element(screen.getByText(/in the wrong spot, one could cost a life/))
      .toBeVisible();
    // A place that is in the map keeps every kind, and has no category field.
    await choose(screen, /Visitor kiosk/);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Visitor kiosk');
    expect(kinds()).toHaveLength(23);
    expect(screen.getByTestId('place-category').query()).toBeNull();
  });

  it('is given up without a change, and undone whole', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await screen.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(focused).toBe('places-add');
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    // A press means what it did before.
    await press(screen, 'kiosk', 0, 0);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Visitor kiosk');

    await screen.getByTestId('places-add').click();
    await press(screen, 'kiosk', -40, 0);
    await screen.getByTestId('place-name').fill('Koto');
    await screen.getByTestId('place-code').fill('G.12');
    await screen.getByRole('button', { name: 'Undo adding Koto' }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    expect(textOf(screen.getByTestId('places-list'))()).not.toContain('Koto');
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
  });

  it('goes along to the newest version when another member saved first', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await press(screen, 'kiosk', -40, 0);
    await screen.getByTestId('place-name').fill('Koto');
    await screen.getByTestId('places-save').click();
    serve([
      [wayfindingVersion(4), yard({ kiosk: { name: 'Welcome point' } })],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('Welcome point');
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Koto');
    expect(screen.getByTestId('places-replaces').query()).toBeNull();
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(addedPlaces()).toMatchObject([{ properties: { name: 'Koto' } }]);
    expect(sent('kiosk')).toMatchObject({
      versionsSeen: 2,
      place: { properties: { name: 'Welcome point' } },
    });
  });

  it('is not added twice when the answer of its save was lost', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await press(screen, 'kiosk', -40, 0);
    await screen.getByTestId('place-name').fill('Koto');
    api.importWayfindingVersion.mockImplementation((_id: string, checked: { map: unknown }) => {
      serve([
        [wayfindingVersion(4), checked.map],
        [DRAFT, yard()],
      ]);
      return Promise.reject(refused('network_error'));
    });
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText('The save could not be confirmed')).toBeVisible();
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(
      screen.getByTestId('places-list').getByRole('button', { name: /Koto/ }).elements(),
    ).toHaveLength(1);

    // It is in the map now: changed and saved like any other place.
    await screen.getByTestId('place-name').fill('Koto Sushi');
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Koto Sushi');
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toContain('Name: Koto → Koto Sushi');
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(addedPlaces()).toMatchObject([{ properties: { name: 'Koto Sushi' } }]);
  });

  it('is not offered to a read-only organisation', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open(true, LOCKED_LICENCE);
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    expect(screen.getByTestId('places-add').query()).toBeNull();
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

  it('T24: says before the save that the room is hidden with its place, and saves it so', async () => {
    serve([[DRAFT, withRoom(inventedMap(), 'Visitor kiosk')]]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await expect
      .element(
        screen.getByText(
          /Its room on the map is hidden with it, unless another public place is in the room/,
        ),
      )
      .toBeVisible();
    await screen.getByRole('radio', { name: 'Hidden' }).click({ force: true });
    await expect
      .poll(textOf(screen.getByTestId('places-warning')))
      .toContain('The room “Visitor kiosk” (Ground) is hidden with its place “Visitor kiosk”.');
    await screen.getByTestId('places-save').click();
    await expect.poll(() => api.importWayfindingVersion.mock.calls.length).toBe(1);
    const [, checked] = api.importWayfindingVersion.mock.lastCall as [
      string,
      { map: { areas: { features: { properties: Record<string, unknown> }[] } } },
    ];
    expect(checked.map.areas.features.map(({ properties }) => properties)).toMatchObject([
      { ref: 'room', name: 'Visitor kiosk', audience: 'hidden' },
    ]);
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

/** The version another member saves meanwhile. */
const THEIRS = wayfindingVersion(4, { importedAt: '2026-12-20T03:00:00.000Z' });
const NEXT = wayfindingVersion(5, { importedAt: '2026-12-21T03:00:00.000Z' });

describe('a check that takes its time', () => {
  usePortalDocument();

  type Checker = ReturnType<typeof draftChecker>;
  /** The editor with a checker that answers when the test says so. */
  const slow = async () => {
    const check = vi.fn<Checker['check']>();
    const stop = vi.fn();
    vi.mocked(draftChecker).mockReturnValue({ check, stop });
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    const asked = async (times: number) => {
      await expect.poll(() => check.mock.calls.length).toBe(times);
      return check.mock.lastCall![0];
    };
    return { screen, asked, stop, check };
  };
  const held = (screen: Screen) =>
    expect.element(screen.getByTestId('places-save')).toHaveAttribute('aria-disabled', 'true');
  const NOTHING = 'The map checker found nothing against these changes.';

  it('says so and holds Save until the very changes on the page have passed', async () => {
    const { screen, asked } = await slow();
    await screen.getByTestId('place-name').fill('Help desk');
    const first = await asked(1);
    await expect.element(screen.getByTestId('places-checking')).toHaveTextContent('Checking…');
    await held(screen);
    expect(textOf(screen.getByTestId('places-checks'))()).toBe('');
    first.tell(findingsOf(checkDraft(first.opened, first.edits, first.uses)));
    await expect.poll(textOf(screen.getByTestId('places-checking'))).toBe('');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await expect.poll(textOf(screen.getByTestId('places-checks'))).toContain(NOTHING);
    // The member goes on typing: nothing passes any more, and nothing says that it did.
    await screen.getByTestId('place-name').fill('Help');
    await expect.element(screen.getByTestId('places-checking')).toHaveTextContent('Checking…');
    expect(textOf(screen.getByTestId('places-checks'))()).not.toContain(NOTHING);
    await held(screen);
    await screen.getByTestId('places-save').click({ force: true });
    const second = await asked(2);
    // An answer of before is not taken for these changes.
    first.tell(findingsOf(checkDraft(first.opened, first.edits, first.uses)));
    await held(screen);
    second.tell(findingsOf(checkDraft(second.opened, second.edits, second.uses)));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(api.importWayfindingVersion).toHaveBeenCalledOnce();
    expect(sent('kiosk').place?.properties).toMatchObject({ name: 'Help' });
  });

  it('never passes changes that could not be checked, and checks them again when asked', async () => {
    const { screen, asked, stop } = await slow();
    await screen.getByTestId('place-name').fill('Help desk');
    (await asked(1)).tell(null);
    const checks = screen.getByTestId('places-checks');
    await expect.poll(textOf(checks)).toContain('Could not check these changes');
    expect(textOf(checks)()).not.toContain(NOTHING);
    await held(screen);
    await expectAccessible('page wayfinding places, not checked');
    await screen.getByTestId('places-check-again').click();
    // The button is gone: the keyboard goes on at the changes, not at the top of the page.
    await expect.element(screen.getByTestId('places-check-again')).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    const again = await asked(2);
    expect(again.edits).toEqual([{ edit: 'name', ref: 'kiosk', to: 'Help desk' }]);
    await expect.element(screen.getByTestId('places-checking')).toBeVisible();
    again.tell({ ok: true, effects: [], warnings: [] });
    await expect.poll(textOf(checks)).toContain(NOTHING);
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.unmount();
    expect(stop).toHaveBeenCalled();
  });

  const CLEAN = { ok: true, effects: [], warnings: [] } as const;
  const warned = (message: string) => ({
    ...CLEAN,
    effects: [{ key: 'one', tone: 'warning' as const, message }],
  });

  it('has a screen reader say what is new, and nothing at each pause in typing', async () => {
    const { screen, asked, check } = await slow();
    const name = screen.getByTestId('place-name');
    /** What is read out by itself: “Checking…”, and what the check says. */
    const readOut = () =>
      [...document.querySelectorAll('[role="status"]')]
        .map(({ textContent }) => textContent)
        .filter((text) => text.includes('Checking…') || text.includes(NOTHING));
    const seen = () =>
      expect.poll(() => document.body.textContent.split(NOTHING).length, { interval: 10 });
    const atOnce = () => check.mockImplementationOnce(({ tell }) => tell(CLEAN));
    atOnce();
    await name.fill('Help desk');
    await seen().toBe(2);
    expect(readOut()).toEqual([NOTHING]);
    atOnce();
    await name.fill('Help');
    await seen().toBe(1);
    await expect.element(screen.getByTestId('places-checking')).toHaveTextContent('Checking…');
    expect(readOut()).toEqual([]);
    await seen().toBe(2);
    expect(readOut()).toEqual([]);
    // One that takes a second is said, and so is what comes of it.
    await name.fill('Hel');
    const long = await asked(3);
    await expect.poll(readOut, { timeout: 3_000 }).toEqual(['Checking…']);
    expect(textOf(screen.getByTestId('places-checking'))()).toBe('Checking…');
    long.tell(CLEAN);
    await expect.poll(readOut).toEqual([NOTHING]);
    // So is that nothing is in the way any more.
    check.mockImplementationOnce(({ tell }) => tell(warned('Something else stops.')));
    await name.fill('He');
    await expect.element(screen.getByText('Something else stops.')).toBeVisible();
    atOnce();
    await name.fill('H');
    await expect.poll(readOut).toEqual([NOTHING]);
  });

  it('keeps what was found to be read while the next check of the same draft waits', async () => {
    const { screen, asked } = await slow();
    const [name, code] = [screen.getByTestId('place-name'), screen.getByTestId('place-code')];
    const checks = screen.getByTestId('places-checks');
    await name.fill('');
    const first = await asked(1);
    first.tell(findingsOf(checkDraft(first.opened, first.edits, first.uses)));
    await expect.element(screen.getByTestId('places-refusals')).toBeVisible();
    const refusal = textOf(checks)();
    await code.fill('K1');
    const second = await asked(2);
    expect(textOf(screen.getByTestId('places-checking'))()).toBe('Checking…');
    expect(textOf(checks)()).toBe(refusal);
    second.tell(warned('Something else stops.'));
    await expect.poll(textOf(checks)).toContain('Something else stops.');
    await code.fill('K2');
    await asked(3);
    expect(textOf(screen.getByTestId('places-checking'))()).toBe('Checking…');
    expect(textOf(checks)()).toContain('Something else stops.');
  });

  it('forgets what was found once no change is left', async () => {
    const { screen, asked } = await slow();
    const name = screen.getByTestId('place-name');
    const checks = screen.getByTestId('places-checks');
    const none = () => expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await name.fill('Help desk');
    const first = await asked(1);
    first.tell(warned('Of the undone change.'));
    await expect.poll(textOf(checks)).toContain('Of the undone change.');
    await name.fill('Visitor kiosk');
    await none();
    await name.fill('Help');
    await expect.element(screen.getByTestId('places-checking')).toHaveTextContent('Checking…');
    expect(textOf(checks)()).toBe('');
    // Nor does an answer count that comes after the change was undone.
    const second = await asked(2);
    await name.fill('Visitor kiosk');
    await none();
    await name.fill('Desk');
    second.tell(warned('Of the undone change.'));
    await asked(3);
    expect(textOf(checks)()).toBe('');
  });

  it('shows nothing found on the version before once another one is open', async () => {
    const { screen, asked } = await slow();
    api.importWayfindingVersion.mockReset();
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    await screen.getByTestId('place-name').fill('Help desk');
    const checks = screen.getByTestId('places-checks');
    (await asked(1)).tell(warned('Of the old version.'));
    await expect.poll(textOf(checks)).toContain('Of the old version.');
    await screen.getByTestId('places-save').click();
    serve([
      [wayfindingVersion(4), yard()],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    const second = await asked(2);
    expect(second.opened.version.id).toBe(wayfindingVersion(4).id);
    expect(textOf(screen.getByTestId('places-checking'))()).toBe('Checking…');
    expect(textOf(checks)()).toBe('');
  });

  it('sends nothing that does not pass once more in the page', async () => {
    const { screen, asked } = await slow();
    await screen.getByTestId('place-name').fill('');
    (await asked(1)).tell({ ok: true, effects: [], warnings: [] });
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-refusals')).toBeVisible();
    await held(screen);
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });
});

describe('a hidden room that would come back with its place', () => {
  usePortalDocument();

  /** The yard with its kiosk hidden, called “Collection”, in a hidden room called `room`. */
  const store = (room: string | null, place = 'Collection') => {
    const map = withRoom(yard({ kiosk: { name: place, audience: 'hidden' } }) as never, room);
    const { features } = map['areas'] as { features: { properties: Record<string, unknown> }[] };
    features[0]!.properties['audience'] = 'hidden';
    return map;
  };
  /** The same, with the place a few metres east of its room. */
  const storeBeside = () => {
    const map = store('Key cupboard') as unknown as Yard;
    const kiosk = map.places.features.find(({ properties }) => properties['ref'] === 'kiosk');
    kiosk!.geometry.coordinates = [135.0004, -30.00001];
    return map;
  };
  const question = (screen: Screen) => screen.getByTestId('places-room-returns');
  const answer = async (screen: Screen, which: 'confirm' | 'cancel') => {
    await expect.element(question(screen)).toBeVisible();
    await held();
    await screen.getByTestId(`places-room-returns-${which}`).click();
  };
  const see = (screen: Screen, who: 'Visitors' | 'Hidden') =>
    screen.getByRole('radio', { name: who }).click({ force: true });
  const seenBy = (screen: Screen, who: 'Visitors' | 'Hidden') =>
    expect.element(screen.getByRole('radio', { name: who })).toBeChecked();
  const CUPBOARD =
    'Visitors would also see the room “Key cupboard” (Ground), which “Collection” stands in.';
  const changes = (screen: Screen) => textOf(screen.getByTestId('places-changes'));
  const savedRoom = () => {
    const [, checked] = api.importWayfindingVersion.mock.lastCall as [
      string,
      { map: { areas: { features: { properties: Record<string, unknown> }[] } } },
    ];
    return checked.map.areas.features[0]?.properties;
  };

  it('names the room before the place is shown; cancelled, both stay hidden', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await expect.element(question(screen)).toBeVisible();
    await expect.poll(textOf(question(screen))).toContain(CUPBOARD);
    // Never the answer of a stray Enter.
    await expect.poll(focused).toBe('places-room-returns-cancel');
    expect(textOf(screen.getByTestId('places-room-returns-cancel'))()).toBe('Cancel showing');
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    await answer(screen, 'cancel');
    await expect.element(question(screen)).not.toBeVisible();
    await seenBy(screen, 'Hidden');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(document.activeElement?.closest('[data-testid="place-fields"]')).not.toBeNull();
  });

  it('shows both once the member says so, asks no more of that room, and saves both', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    expect(textOf(screen.getByTestId('places-room-returns-confirm'))()).toBe(
      'Show both with this room name',
    );
    await answer(screen, 'confirm');
    await seenBy(screen, 'Visitors');
    // Typed letter by letter, and over a name left empty for a moment, which cannot be saved.
    const name = screen.getByTestId('place-name');
    await name.clear();
    await userEvent.type(name, 'Pick up');
    await expect.element(name).toHaveValue('Pick up');
    await expect.element(question(screen)).not.toBeVisible();
    // Hidden and shown again is a new choice.
    await see(screen, 'Hidden');
    await see(screen, 'Visitors');
    await expect.element(question(screen)).toBeVisible();
    await answer(screen, 'confirm');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(savedRoom()).toMatchObject({ name: 'Key cupboard', audience: 'public' });
    expect(sent('kiosk').place?.properties).toMatchObject({ name: 'Pick up', audience: 'public' });
  });

  it('does not ask again while a name is typed that begins with the room’s', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await answer(screen, 'confirm');
    const name = screen.getByTestId('place-name');
    await name.clear();
    await userEvent.type(name, 'Key cupboard 2');
    await expect.element(name).toHaveValue('Key cupboard 2');
    await expect.element(question(screen)).not.toBeVisible();
  });

  it('asks when the place is shown, also while a new place has no name yet', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await screen.getByTestId('places-put').click();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await expect.element(question(screen)).toBeVisible();
    await answer(screen, 'cancel');
    await seenBy(screen, 'Hidden');
    // The new place can be named: nothing waits to be asked.
    await choose(screen, /New place|No name|Unnamed/i);
    await userEvent.type(screen.getByTestId('place-name'), 'Pick up');
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Pick up');
  });

  it('shows a long room name whole on a narrow phone, and reads the question out', async () => {
    const name = 'K'.repeat(100);
    serve([[DRAFT, store(name)]]);
    const screen = await open();
    await choose(screen, /Collection/);
    const { innerWidth, innerHeight } = window;
    try {
      await browserPage.viewport(320, innerHeight);
      await see(screen, 'Visitors');
      await expect.element(question(screen)).toBeVisible();
      await expect.element(question(screen)).toHaveAccessibleDescription(new RegExp(`“${name}”`));
      for (const part of question(screen).element().querySelectorAll('*')) {
        expect(part.scrollWidth, part.className).toBeLessThanOrEqual(part.clientWidth || 320);
      }
    } finally {
      await browserPage.viewport(innerWidth, innerHeight);
    }
  });

  it('says that a room with no name would be seen', async () => {
    serve([[DRAFT, store(null)]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await expect.poll(textOf(question(screen))).toContain('It has no name.');
    expect(textOf(screen.getByTestId('places-room-returns-confirm'))()).toBe('Show both');
  });

  it('asks when an Undo puts a shown place back into the room', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await screen.getByTestId('place-east').fill('9');
    await see(screen, 'Visitors');
    await expect.poll(changes(screen)).toContain('Visitors');
    await expect.element(question(screen)).not.toBeVisible();
    const undo = screen.getByRole('button', { name: /^Undo position/ });
    await undo.click();
    await expect.poll(textOf(question(screen))).toContain(CUPBOARD);
    await answer(screen, 'cancel');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('9');
    await expect.poll(focused).toBe('Undo');
    await undo.click();
    await answer(screen, 'confirm');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('0');
    await seenBy(screen, 'Visitors');
    // The button pressed has gone with its change.
    await expect.poll(focused).toBe('places-draft');
  });

  it('asks when a shown place is moved into the room, and cancelled the place stays put', async () => {
    serve([[DRAFT, storeBeside()]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await expect.element(question(screen)).not.toBeVisible();
    await screen.getByTestId('place-east').fill('-12');
    await expect.element(question(screen)).toBeVisible();
    expect(textOf(screen.getByTestId('places-room-returns-cancel'))()).toBe('Cancel this change');
    await answer(screen, 'cancel');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('0');
    await seenBy(screen, 'Visitors');
    await screen.getByTestId('place-east').fill('-12');
    await answer(screen, 'confirm');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('-12');
  });

  it('goes on where the member was typing after a yes', async () => {
    serve([[DRAFT, storeBeside()]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    const east = screen.getByTestId('place-east');
    await east.clear();
    await userEvent.type(east, '-12');
    await answer(screen, 'confirm');
    await expect.element(question(screen)).not.toBeVisible();
    await expect.poll(focused).toBe('place-east');
    await userEvent.type(east, '.5');
    await expect.element(east).toHaveValue('-12.5');
    // In the middle of the text as well: the “1” is taken away and put back.
    await userEvent.type(east, '{ArrowLeft>4/}{Delete}');
    await expect.element(east).toHaveValue('-2.5');
    await userEvent.type(east, '1');
    await answer(screen, 'confirm');
    await expect.element(question(screen)).not.toBeVisible();
    await userEvent.type(east, '{Backspace}');
    await expect.element(east).toHaveValue('-2.5');
  });

  it('asks when a shown place is dragged into the room', async () => {
    serve([[DRAFT, store('Key cupboard')]]);
    const screen = await open();
    await choose(screen, /Collection/);
    const markX = () =>
      screen
        .getByTestId('places-picture')
        .element()
        .querySelector('[data-ref="kiosk"] .tx-places-picture__mark')!
        .getBoundingClientRect().x;
    const inside = markX();
    await screen.getByTestId('place-east').fill('9');
    await see(screen, 'Visitors');
    await expect.poll(changes(screen)).toContain('Visitors');
    await expect.element(question(screen)).not.toBeVisible();
    drag(screen, 'kiosk', inside - markX(), 0);
    await expect.poll(textOf(question(screen))).toContain(CUPBOARD);
    await answer(screen, 'cancel');
    await expect.element(screen.getByTestId('place-east')).toHaveValue('9');
  });

  /** The kiosk shown, its room accepted, then a save that another member's version came before. */
  const lateSave = async (theirs: unknown) => {
    serve([[DRAFT, store('Key cupboard')]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await answer(screen, 'confirm');
    await screen.getByTestId('place-code').fill('K1');
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, theirs],
      [DRAFT, store('Key cupboard')],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    return screen;
  };
  it('asks again on a newer version whose room has another name, and keeps the other changes', async () => {
    const screen = await lateSave(store('Safe'));
    await expect.element(question(screen)).toBeVisible();
    await expect.poll(textOf(question(screen))).toContain('the room “Safe” (Ground)');
    expect(textOf(question(screen))()).toContain(
      'If you cancel, your changes that show these rooms, or places in them, are left out. Your other changes stay.',
    );
    await answer(screen, 'cancel');
    await expect.poll(changes(screen)).toContain('K1');
    expect(changes(screen)()).not.toContain('Who sees it');
    await seenBy(screen, 'Hidden');
    // Not lost: the place can still be shown, with the same question.
    await see(screen, 'Visitors');
    await answer(screen, 'confirm');
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(savedRoom()).toMatchObject({ name: 'Safe', audience: 'public' });
  });

  it('names every room when a newer version has two', async () => {
    /** Two hidden places, each in a hidden room of its own when `rooms`, and one that is shown. */
    const two = (rooms: boolean) => {
      const map = store('Key cupboard') as unknown as Yard & {
        areas: {
          features: {
            geometry: { coordinates: number[][][] };
            properties: Record<string, unknown>;
          }[];
        };
      };
      const gate = map.places.features[0]!;
      const lobby = structuredClone(gate);
      gate.properties['audience'] = 'hidden';
      Object.assign(lobby.properties, { ref: 'lobby', name: 'Lobby' });
      lobby.geometry.coordinates = [135.00015, -30.00001];
      map.places.features.push(lobby);
      const [cupboard] = map.areas.features;
      const safe = structuredClone(cupboard!);
      Object.assign(safe.properties, { ref: 'room-2', name: 'Safe' });
      for (const point of safe.geometry.coordinates.flat()) point[0]! -= 0.00028;
      map.areas.features = rooms ? [cupboard!, safe] : [];
      return map;
    };
    serve([[DRAFT, two(false)]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    for (const name of [/Collection/, /Front gate/]) {
      await choose(screen, name);
      await see(screen, 'Visitors');
      await seenBy(screen, 'Visitors');
    }
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, two(true)],
      [DRAFT, two(false)],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect
      .element(screen.getByRole('dialog', { name: 'Show these rooms to visitors?' }))
      .toBeVisible();
    const said = textOf(question(screen))();
    expect(said).toContain(CUPBOARD);
    expect(said).toContain('the room “Safe” (Ground), which “Front gate” stands in.');
    expect(textOf(screen.getByTestId('places-room-returns-confirm'))()).toBe(
      'Show these rooms too',
    );
  });

  it('asks for another version chosen from the list as well', async () => {
    serve([
      [DRAFT, store('Key cupboard')],
      [PUBLISHED, store('Safe')],
    ]);
    const screen = await open();
    await choose(screen, /Collection/);
    await see(screen, 'Visitors');
    await answer(screen, 'confirm');
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.element(question(screen)).toBeVisible();
    await expect.poll(textOf(question(screen))).toContain('the room “Safe” (Ground)');
    await held();
    await screen.getByRole('button', { name: 'Close' }).click();
    await expect.element(question(screen)).not.toBeVisible();
    await seenBy(screen, 'Hidden');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    // Back on the first version the place is hidden, so the yes given there is over.
    await screen.getByTestId('places-start-from').selectOptions(DRAFT.id);
    await expect.element(screen.getByTestId('places-start-from')).toHaveValue(DRAFT.id);
    await expect.element(screen.getByTestId('places-start-from')).toBeEnabled();
    await see(screen, 'Visitors');
    await expect.element(question(screen)).toBeVisible();
    await expect.poll(textOf(question(screen))).toContain(CUPBOARD);
  });

  it('puts the show on the newer version once the member says so', async () => {
    const screen = await lateSave(store('Safe'));
    await answer(screen, 'confirm');
    await seenBy(screen, 'Visitors');
    expect(changes(screen)()).toContain('K1');
  });

  it('asks nothing on a newer version that has the room as it was accepted', async () => {
    const screen = await lateSave(store('Key cupboard'));
    await expect.poll(changes(screen)).toContain('K1');
    await seenBy(screen, 'Visitors');
    await expect.element(question(screen)).not.toBeVisible();
  });
});

describe('removing a place', () => {
  usePortalDocument();

  const remove = (screen: Screen) => screen.getByRole('button', { name: 'Remove this place' });
  const hint =
    'To close it for a while, hide it instead: shared addresses and printed codes to it work again when you show it.';
  const protectedPlace =
    'A defibrillator, a first aid room or an assembly point cannot be removed here. Hide it instead.';
  const tabTo = async (target: Locator) => {
    await expect.element(target).toBeVisible();
    for (let n = 0; n < 35 && document.activeElement !== target.element(); n++)
      await userEvent.tab();
    await expect.element(target).toHaveFocus();
  };

  it('by keyboard alone: choose, remove from list and picture, focus Changes, undo', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    const kiosk = screen.getByTestId('places-list').getByRole('button', { name: /Visitor kiosk/ });
    const picture = screen.getByTestId('places-picture');
    const mark = () => picture.element().querySelector('[data-ref="kiosk"]');
    await tabTo(kiosk);
    expect(mark()).not.toBeNull();
    await userEvent.type(kiosk, '{Enter}', { skipClick: true });
    await tabTo(remove(screen));
    await expect.element(remove(screen)).toHaveAccessibleDescription(hint);
    await userEvent.type(remove(screen), '{Enter}', { skipClick: true });
    await expect.poll(focused).toBe('places-draft');
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    expect(screen.getByRole('dialog').query()).toBeNull();
    expect(kiosk.query()).toBeNull();
    expect(mark()).toBeNull();
    await expect.element(picture).toHaveAccessibleName(/2 places/);
    const changes = screen.getByTestId('places-changes');
    expect(changes.getByRole('listitem').elements()).toHaveLength(1);
    expect(textOf(changes)()).toContain('Visitor kiosk (Ground). Remove');
    await userEvent.tab();
    const undo = screen.getByRole('button', { name: 'Undo removing Visitor kiosk' });
    await expect.element(undo).toHaveFocus();
    await userEvent.type(undo, '{Enter}', { skipClick: true });
    await expect.poll(focused).toBe('places-draft');
    await expect.element(kiosk).toHaveAttribute('aria-pressed', 'false');
    expect(mark()).not.toBeNull();
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('keeps Changes clear of the sticky header when the place fields collapse on a phone', async () => {
    const { innerWidth, innerHeight } = window;
    try {
      await browserPage.viewport(375, 812);
      serve([[DRAFT, withRoom(inventedMap(), 'Office')]]);
      api.listWayfindingApps.mockResolvedValue(
        [1, 2, 3].map((n) => wayfindingApp(n, { mapId: WID(101), hereRef: 'kiosk' })),
      );
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await tabTo(remove(screen));
      await userEvent.type(remove(screen), '{Enter}', { skipClick: true });
      await expect.element(screen.getByTestId('places-warning')).toBeVisible();
      const group = screen.getByTestId('places-draft');
      await expect.element(group).toHaveFocus();
      const header = screen.getByRole('banner').element().getBoundingClientRect();
      const draft = group.element().getBoundingClientRect();
      expect(draft.top).toBeGreaterThanOrEqual(header.bottom);
      expect(draft.bottom).toBeLessThanOrEqual(window.innerHeight);
    } finally {
      await browserPage.viewport(innerWidth, innerHeight);
    }
  });

  it('discards earlier changes to that place alone and undoes to the opened version', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Front gate/);
    await screen.getByTestId('place-code').fill('G1');
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('East desk');
    await screen.getByTestId('place-kind').selectOptions('Defibrillator');
    await remove(screen).click();
    const changes = screen.getByTestId('places-changes');
    expect(changes.getByRole('listitem').elements()).toHaveLength(2);
    await changes.getByRole('button', { name: 'Undo removing Visitor kiosk' }).click();
    await choose(screen, /Visitor kiosk/);
    await expect.element(screen.getByTestId('place-kind')).toHaveValue('information');
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Visitor kiosk');
    expect(changes.getByRole('listitem').elements()).toHaveLength(1);
    expect(textOf(changes)()).toContain('Front gate (Ground). Code: none → G1');
  });

  it('drops a place added but not yet saved, without leaving a removal to undo', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await screen.getByTestId('places-put').click();
    await screen.getByTestId('place-name').fill('Studio');
    await remove(screen).click();
    await expect.poll(focused).toBe('places-draft');
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(textOf(screen.getByTestId('places-list'))()).not.toContain('Studio');
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
  });

  it('treats an add whose answer was lost as saved, and settles a lost removal too', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await screen.getByTestId('places-add').click();
    await screen.getByTestId('places-put').click();
    await screen.getByTestId('place-name').fill('Studio');
    const versions: [WayfindingVersionDto, unknown][] = [[DRAFT, yard()]];
    api.importWayfindingVersion.mockImplementation((_id: string, checked: { map: unknown }) => {
      versions.unshift([wayfindingVersion(versions.length + 2), checked.map]);
      serve(versions);
      return Promise.reject(refused('network_error'));
    });
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await remove(screen).click();
    await expect
      .element(screen.getByRole('button', { name: 'Undo removing Studio' }))
      .toBeVisible();
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    expect(api.importWayfindingVersion).toHaveBeenCalledTimes(2);
    expect(addedPlaces()).toEqual([]);
    expect(sent('kiosk').versionsSeen).toBe(2);
  });

  it('offers no removal when the member cannot edit or the place was an emergency place', async () => {
    serve([[DRAFT, yard()]]);
    const locked = await open(true, LOCKED_LICENCE);
    await choose(locked, /Visitor kiosk/);
    expect(remove(locked).query()).toBeNull();
    await locked.renewed();
    await expect.element(remove(locked)).toBeVisible();
    await locked.asViewer();
    expect(remove(locked).query()).toBeNull();
    await locked.unmount();
    serve([
      [
        DRAFT,
        yard({
          kiosk: { kind: 'aed' },
          plant: { kind: 'first_aid' },
          'front-gate': { kind: 'assembly_point' },
        }),
      ],
    ]);
    const screen = await open();
    for (const name of [/Visitor kiosk/, /Plant room/, /Front gate/]) {
      await choose(screen, name);
      await expect.element(screen.getByText(protectedPlace)).toBeVisible();
      expect(remove(screen).query()).toBeNull();
      await screen.getByTestId('place-kind').selectOptions('Room');
      await expect.element(screen.getByText(protectedPlace)).toBeVisible();
      expect(remove(screen).query()).toBeNull();
    }
  });

  it('refuses the last public place before sending anything', async () => {
    serve([[DRAFT, yard({ kiosk: { audience: 'hidden' } })]]);
    const screen = await open();
    await choose(screen, /Front gate/);
    await remove(screen).click();
    await expect.element(screen.getByText('At least one place has to stay public.')).toBeVisible();
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('puts a removal on a changed place with a note and checks the new kind again', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await remove(screen).click();
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, yard({ kiosk: { kind: 'aed', name: 'First floor' } })],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect
      .element(screen.getByTestId('places-replaces'))
      .toHaveTextContent(
        'This version has another value here than the one you made the change on. Saving replaces it: undo your change to keep it.',
      );
    await expect.element(screen.getByTestId('places-refusals')).toHaveTextContent(protectedPlace);
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByRole('button', { name: 'Undo removing First floor' }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('says nothing of another value for a place removed after the newest version was opened', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Front gate/);
    await screen.getByTestId('place-code').fill('G1');
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, yard({ kiosk: { name: 'Help desk' } })],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await choose(screen, /Help desk/);
    await remove(screen).click();
    await expect
      .element(screen.getByRole('button', { name: 'Undo removing Help desk' }))
      .toBeVisible();
    expect(screen.getByTestId('places-replaces').query()).toBeNull();
  });

  describe('while the page reads whether a lost save went through (CMS-262)', () => {
    /** A save that the server took and whose answer was lost, with the list of versions waiting. */
    const loseAnswer = async (screen: Screen) => {
      let answer: (took: boolean) => void = () => {};
      api.importWayfindingVersion.mockImplementationOnce(
        (_id: string, checked: { map: unknown }) => {
          serve([
            [wayfindingVersion(3), checked.map],
            [DRAFT, yard()],
          ]);
          api.listWayfindingVersions.mockReturnValueOnce(
            new Promise((resolve, reject) => {
              answer = (took) => {
                if (took) resolve([wayfindingVersion(3), DRAFT]);
                else reject(refused('network_error'));
              };
            }),
          );
          return Promise.reject(refused('network_error'));
        },
      );
      await screen.getByTestId('places-save').click();
      await expect.element(screen.getByText('The save could not be confirmed')).toBeVisible();
      return (took: boolean) => {
        answer(took);
      };
    };
    const state = (screen: Screen) => textOf(screen.getByTestId('places-save-state'));
    const CHANGES = {
      'a removal': async (screen: Screen) => {
        await remove(screen).click();
        return 'Undo removing Visitor kiosk';
      },
      'a hide': async (screen: Screen) => {
        await screen.getByRole('radio', { name: 'Hidden' }).click({ force: true });
        return 'Undo who sees it of Visitor kiosk';
      },
      'a new name': async (screen: Screen) => {
        await screen.getByTestId('place-name').fill('Help desk');
        return 'Undo name of Visitor kiosk';
      },
    };

    it.each(Object.entries(CHANGES))(
      'takes no Undo of %s, and then shows what was saved',
      async (what, change) => {
        serve([[DRAFT, yard()]]);
        const screen = await open();
        await choose(screen, /Visitor kiosk/);
        const button = await change(screen);
        const answer = await loseAnswer(screen);
        const undo = screen.getByRole('button', { name: button });
        await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
        await undo.click({ force: true });
        expect(state(screen)()).toBe('Checking whether the save went through…');
        await expect.element(screen.getByTestId('places-save')).toHaveAttribute('aria-disabled');
        answer(true);
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
        expect(state(screen)()).toBe('Saved');
        await expect.poll(focused).toBe('places-draft');
        const list = textOf(screen.getByTestId('places-list'));
        if (what === 'a removal') expect(list()).not.toContain('Visitor kiosk');
        else expect(list()).toContain(what === 'a hide' ? 'Ground, Hidden' : 'Help desk');
        // From here on the next save is made on the version that holds it.
        await choose(screen, /Front gate/);
        await screen.getByTestId('place-code').fill('G1');
        api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
        await screen.getByTestId('places-save').click();
        await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
        expect(sent('front-gate').versionsSeen).toBe(2);
      },
    );

    it('takes no Remove either, of a place just added', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await screen.getByTestId('places-add').click();
      await screen.getByTestId('places-put').click();
      await screen.getByTestId('place-name').fill('Studio');
      const answer = await loseAnswer(screen);
      await expect.element(remove(screen)).toHaveAttribute('aria-disabled', 'true');
      await remove(screen).click({ force: true });
      answer(true);
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      expect(textOf(screen.getByTestId('places-list'))()).toContain('Studio');
      expect(state(screen)()).toBe('Saved');
    });

    it('puts no new place down', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      await screen.getByTestId('places-add').click();
      const put = screen.getByTestId('places-put');
      await expect.element(put).not.toHaveAttribute('aria-disabled');
      const answer = await loseAnswer(screen);
      await expect.element(put).toHaveAttribute('aria-disabled', 'true');
      answer(false);
      await expect.element(put).not.toHaveAttribute('aria-disabled');
    });

    it('may be edited again when that read fails, and never says “Saved” then', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      const answer = await loseAnswer(screen);
      const reads = screen.getByText(/The map is read again to see whether it went through/);
      await expect.element(reads).toBeVisible();
      answer(false);
      await expect
        .element(screen.getByText(/Reading the map again did not show that it went through/))
        .toBeVisible();
      expect(reads.query()).toBeNull();
      const undo = screen.getByRole('button', { name: 'Undo name of Visitor kiosk' });
      await expect.element(undo).not.toHaveAttribute('aria-disabled');
      expect(state(screen)()).toBe('Unsaved changes');
      await undo.click();
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      expect(state(screen)()).toBe('Save not confirmed');
    });

    it('may be edited again when that read never answers', async () => {
      serve([[DRAFT, yard()]]);
      // The limit is brought near; every other timer stays as it is.
      const real = window.setTimeout.bind(window);
      let late: (() => void) | null = null;
      const limit = vi.spyOn(window, 'setTimeout').mockImplementation(((
        run: () => void,
        ms?: number,
        ...more: unknown[]
      ) => {
        if (ms !== 15_000) return real(run, ms, ...more);
        late = run;
        return real(() => undefined, 0);
      }) as typeof window.setTimeout);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      api.importWayfindingVersion.mockRejectedValueOnce(refused('network_error'));
      // As the API client: it answers only when its signal ends it.
      api.listWayfindingVersions.mockImplementationOnce(
        (_id: string, signal: AbortSignal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(new Error('ended'));
            });
          }),
      );
      await screen.getByTestId('places-save').click();
      const undo = screen.getByRole('button', { name: 'Undo name of Visitor kiosk' });
      await expect.element(undo).toHaveAttribute('aria-disabled', 'true');
      expect(late).not.toBeNull();
      (late as (() => void) | null)?.();
      await expect.element(undo).not.toHaveAttribute('aria-disabled');
      expect(state(screen)()).toBe('Unsaved changes');
      limit.mockRestore();
    });

    it('never says “Saved” after a second save is refused, or when the list was read too early', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      // The list still has the old length: the server may be at the first save yet.
      api.importWayfindingVersion.mockRejectedValueOnce(refused('network_error'));
      await screen.getByTestId('places-save').click();
      await expect.poll(state(screen)).toBe('Unsaved changes');
      api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      await screen.getByTestId('places-save').click();
      await expect.element(screen.getByTestId('places-put-on-newest')).toBeVisible();
      await screen.getByRole('button', { name: 'Undo name of Visitor kiosk' }).click();
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      expect(state(screen)()).toBe('Save not confirmed');
    });

    it('is read by a browser that cannot join two signals too', async () => {
      serve([[DRAFT, yard()]]);
      const any = vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
        throw new TypeError('AbortSignal.any is not a function');
      });
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      const answer = await loseAnswer(screen);
      answer(true);
      await expect.poll(state(screen)).toBe('Saved');
      any.mockRestore();
    });

    it('does not take the page to the changes when nothing had the focus', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      const answer = await loseAnswer(screen);
      (document.activeElement as HTMLElement).blur();
      answer(true);
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      // The focus moves in an effect, after the page is drawn.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(focused()).toBe('the page');
    });

    it('keeps the focus off the page itself when the fields are drawn again', async () => {
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      const answer = await loseAnswer(screen);
      (screen.getByTestId('place-name').element() as HTMLElement).focus();
      answer(true);
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      await expect.poll(focused).toBe('places-draft');
    });
  });

  it('counts a colleague’s removal as done while keeping other changes', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await remove(screen).click();
    await choose(screen, /Front gate/);
    await screen.getByTestId('place-code').fill('G1');
    await screen.getByTestId('places-save').click();
    const theirs = yard();
    theirs.places.features.splice(1, 1);
    serve([
      [THEIRS, theirs],
      [DRAFT, yard()],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.element(screen.getByTestId('places-start-from')).toHaveValue(THEIRS.id);
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    expect(screen.getByTestId('places-changes').getByRole('listitem').elements()).toHaveLength(1);
    expect(textOf(screen.getByTestId('places-changes'))()).toContain('Code: none → G1');
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`shows the choices and consequences before saving the checked map (${scheme})`, async () => {
      const document = WayfindingMapV2Schema.parse(withRoom(inventedMap(), 'Office'));
      Object.assign(document.places.features[1]?.properties ?? {}, { category: 'food' });
      Object.assign(document.places.features[2]?.properties ?? {}, { kind: 'first_aid' });
      serve([[DRAFT, document]]);
      api.listWayfindingApps.mockResolvedValue([
        wayfindingApp(1, { name: 'Foyer map', mapId: WID(101), hereRef: 'kiosk' }),
        wayfindingApp(2, {
          name: 'Directory',
          mapId: WID(101),
          hereRef: 'front-gate',
          categories: ['food'],
        }),
      ]);
      api.listWayfindingLinks.mockResolvedValue([
        wayfindingLink(1, { label: 'East sign', startRef: 'kiosk' }),
        wayfindingLink(2, {
          label: 'Old sign',
          startRef: 'kiosk',
          revokedAt: '2026-12-20T01:00:00.000Z',
        }),
      ]);
      api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
      await emulateColorScheme(scheme);
      try {
        const screen = await open();
        await choose(screen, /Plant room/);
        await expect.element(screen.getByText(protectedPlace)).toBeVisible();
        await expectAccessible(`page wayfinding places, removal protected (${scheme})`);
        await choose(screen, /Visitor kiosk/);
        await expect.element(screen.getByText(hint)).toBeVisible();
        await expectAccessible(`page wayfinding places, removal offered (${scheme})`);
        await remove(screen).click();
        const warnings = textOf(screen.getByTestId('places-warning'));
        await expect
          .poll(warnings)
          .toContain('“Foyer map” stands at “Visitor kiosk” (Ground), which you remove');
        expect(warnings()).toContain(
          '“East sign” starts at “Visitor kiosk” (Ground), which you remove',
        );
        expect(warnings()).not.toContain('Old sign');
        expect(warnings()).toContain('“Food and drink”');
        expect(warnings()).toContain(
          'It comes back only when you show it under “Inspect rooms”, with a new map file, an earlier version, or another place shown in it.',
        );
        expect(warnings()).toContain(
          'Shared addresses and printed codes to it will open the map with no place chosen.',
        );
        await expectAccessible(`page wayfinding places, removal pending (${scheme})`);
        await screen.getByTestId('places-save').click();
        await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
        expect(sent('kiosk')).toEqual({ mapId: WID(101), versionsSeen: 1, place: undefined });
        expect(sent('plant').place?.properties['audience']).toBe('hidden');
        expect(api.importWayfindingVersion.mock.lastCall?.[1]).toMatchObject({
          map: { areas: { features: [{ properties: { audience: 'hidden' } }] } },
        });
      } finally {
        await emulateColorScheme(null);
      }
    });
  }
});

describe('a refused row on a phone', () => {
  it('wraps a long place name, so that no sentence runs off the window', async () => {
    const name = 'Centre for Innovation and Learning Meeting Room 3.02 North Wing';
    const screen = await render(
      <div style={{ inlineSize: '280px' }}>
        <MapFindings
          findings={[
            { key: 'a', where: 'Row 2', feature: name, message: 'Too far.', code: null },
            { key: 'b', where: 'Row 3', feature: 'Hall', message: 'Too far.', code: null },
          ]}
          label="What was refused"
          tone="fault"
          testId="refused"
        />
      </div>,
    );
    const list = screen.getByTestId('refused').element();
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  });
});

describe('a place saved from a CSV list', () => {
  usePortalDocument();
  for (const scheme of ['light', 'dark'] as const) {
    it(`opens as a hidden, editable place with its room code (${scheme})`, async () => {
      const base = checkForEditing(inventedMap()).checked;
      const list = readPlaceText(
        'Name,Use,Code,Lat,Lng\nPottery studio,room,P-2,-30.00001,135.00010',
        base,
      );
      if (!list.ok) throw new Error('expected a readable list');
      const draft = applyWayfindingPlaceEdits(base, editsOf(list.matches, new Set(['2'])));
      if (!draft.ok) throw new Error('expected a valid draft');
      serve([[DRAFT, draft.checked.map]]);
      await emulateColorScheme(scheme);
      try {
        const screen = await open();
        await choose(screen, /Pottery studio/);
        await expect.element(screen.getByTestId('place-code')).toHaveValue('P-2');
        await expect.element(screen.getByRole('radio', { name: 'Hidden' })).toBeChecked();
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
        await expectAccessible(`page wayfinding places, hidden place from list (${scheme})`);
      } finally {
        await emulateColorScheme(null);
      }
    });
  }
});

describe('a place that becomes a defibrillator', () => {
  usePortalDocument();

  it('T24: is said so before the save, hidden or not', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Plant room/);
    await screen.getByTestId('place-kind').selectOptions('Defibrillator');
    await expect
      .poll(textOf(screen.getByTestId('places-emergency')))
      .toBe('“Plant room” (Ground): Defibrillator (AED). It is hidden from visitors.');
    await expect.element(screen.getByText('Check these emergency places')).toBeVisible();
    await expectAccessible('wayfinding places, an emergency place changed');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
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
    serve([
      [THEIRS, yard({ kiosk: { name: 'Welcome point' }, 'front-gate': { code: 'G9' } })],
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

  it('keeps the changes after a lost answer when the newest version is somebody else’s', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    api.importWayfindingVersion.mockImplementationOnce(() => {
      serve([
        [THEIRS, yard({ kiosk: { name: 'Welcome point' } })],
        [DRAFT, yard()],
      ]);
      return Promise.reject(refused('network_error'));
    });
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText('The save could not be confirmed')).toBeVisible();
    await expect
      .poll(() => api.getWayfindingVersionDocument.mock.lastCall as unknown[] | undefined)
      .toContain(THEIRS.id);
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toContain('Name: Visitor kiosk → Help desk');
    await expect
      .element(screen.getByTestId('places-save-state'))
      .toHaveTextContent('Unsaved changes');
    // The next save still names what the page was made on, so it is refused, not taken.
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-put-on-newest')).toBeVisible();
    expect(sent('kiosk').versionsSeen).toBe(1);
  });

  it('T24: “Start from” is no way round the other member’s version', async () => {
    serve([
      [DRAFT, yard()],
      [PUBLISHED, yard()],
    ]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    serve([
      [THEIRS, yard({ 'front-gate': { code: 'G9' } })],
      [DRAFT, yard()],
      [PUBLISHED, yard()],
    ]);
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-put-on-newest')).toBeVisible();

    // What visitors see now, an older version, is chosen: theirs opens, and the page says so.
    (screen.getByTestId('places-start-from').element() as HTMLElement).focus();
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.element(screen.getByTestId('places-another-added')).toBeVisible();
    await expect.element(screen.getByTestId('places-start-from')).toHaveValue(THEIRS.id);
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('G9');
    await expect.poll(focused).toBe('places-start-from');

    // Chosen again, now that they were told, it opens: nothing came in between.
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.poll(textOf(screen.getByTestId('places-list'))).not.toContain('G9');
    expect(screen.getByTestId('places-another-added').query()).toBeNull();
    await screen.getByTestId('places-start-from').selectOptions(THEIRS.id);
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('G9');

    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
    expect(sent('front-gate')).toMatchObject({
      versionsSeen: 3,
      place: { properties: { code: 'G9' } },
    });
  });

  it('keeps the version shown when the licence is renewed, so a change on an old one is refused', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open(true, LOCKED_LICENCE);
    await choose(screen, /Visitor kiosk/);
    const name = screen.getByTestId('place-name');
    await expect.element(name).toHaveAttribute('readonly');

    // Another member renamed the kiosk; a read of it answers only after the change here.
    serve([
      [THEIRS, yard({ kiosk: { name: 'Welcome point' } })],
      [DRAFT, yard()],
    ]);
    let answer = (_list: readonly WayfindingVersionDto[]): void => undefined;
    api.listWayfindingVersions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await screen.renewed();
    await expect.element(name).not.toHaveAttribute('readonly');
    await name.fill('Help desk');
    answer([THEIRS, DRAFT]);
    await new Promise((done) => setTimeout(done, 100));
    await expect.element(screen.getByTestId('places-start-from')).toHaveValue(DRAFT.id);

    api.listWayfindingVersions.mockReset().mockResolvedValue([THEIRS, DRAFT]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-put-on-newest')).toBeVisible();
    expect(sent('kiosk').versionsSeen).toBe(1);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.element(screen.getByTestId('places-replaces')).toBeVisible();
  });

  it('reads the apps and links again with the version, and keeps the keyboard’s place', async () => {
    serve([[DRAFT, yard()]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByRole('radio', { name: 'Hidden' }).click({ force: true });
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, yard()],
      [DRAFT, yard()],
    ]);
    api.listWayfindingLinks.mockResolvedValue([
      wayfindingLink(1, { label: 'New sign', startRef: 'kiosk' }),
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect
      .poll(textOf(screen.getByTestId('places-warning')))
      .toContain('“New sign” starts at “Visitor kiosk”');
    await expect.poll(focused).toBe('places-draft');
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

  it('shows the first level of a version that has not the one shown before', async () => {
    const renamed = JSON.parse(
      JSON.stringify(inventedMap()).replaceAll('"ground"', '"yard"'),
    ) as unknown;
    serve([
      [DRAFT, yard()],
      [PUBLISHED, renamed],
    ]);
    const screen = await open();
    const picture = screen.getByTestId('places-picture');
    await expect.element(picture).toHaveAccessibleName(/3 places/);
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.element(screen.getByTestId('places-start-from')).toHaveValue(PUBLISHED.id);
    await expect.element(picture).toHaveAccessibleName(/3 places/);
    expect(picture.element().getAttribute('viewBox')).not.toContain('NaN');
  });

  it('keeps the changes when wayfinding is switched off meanwhile', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-name').fill('Help desk');
    const reads = api.getWayfindingMap.mock.calls.length;
    await screen.switched(false);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Help desk');
    expect(screen.getByTestId('places-nothing').query()).toBeNull();
    expect(api.getWayfindingMap).toHaveBeenCalledTimes(reads);
  });

  it('says when few versions are left', async () => {
    const held = (count: number) =>
      Array.from({ length: count }, (_, n) => [wayfindingVersion(100 - n), yard()] as const);
    serve(held(39));
    const enough = await open();
    await expect.element(enough.getByTestId('places-list')).toBeVisible();
    expect(enough.getByTestId('places-few-left').query()).toBeNull();
    await enough.unmount();
    serve(held(40));
    const few = await open();
    await expect
      .poll(textOf(few.getByTestId('places-few-left')))
      .toContain('This map has 40 of the 50 it may have');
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

  it('shows the places of a read-only organisation, either version, and offers no save', async () => {
    serve([
      [DRAFT, yard()],
      [PUBLISHED, yard({ kiosk: { name: 'Old desk' } })],
    ]);
    const screen = await open(true, LOCKED_LICENCE);
    const editor = screen.getByTestId('place-editor');
    // The one sentence every read-only note says while the licence stops the change.
    await expect
      .element(editor.getByText('This organisation is read-only, so nothing here can be edited.'))
      .toBeVisible();
    expect(screen.getByTestId('places-save').query()).toBeNull();
    // Nothing is on its way: a screen reader is not told to wait.
    await expect.element(editor).not.toHaveAttribute('aria-busy');
    const start = screen.getByTestId('places-start-from');
    await expect.element(start).toBeEnabled();
    await start.selectOptions(PUBLISHED.id);
    await expect.poll(textOf(screen.getByTestId('places-list'))).toContain('Old desk');
    await choose(screen, /Old desk/);
    await expect.element(screen.getByTestId('place-name')).toHaveAttribute('readonly');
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

/** An invented plan, drawn afresh so the browser reads real PNG and JPEG files. */
async function planFile(type = 'image/png', width = 400, height = 200) {
  const canvas = new OffscreenCanvas(width, height);
  const pen = canvas.getContext('2d');
  if (pen === null) throw new Error('no canvas');
  pen.lineWidth = 4;
  pen.strokeRect(4, 4, width - 8, height - 8);
  pen.strokeRect(4, 4, width / 3, height / 3);
  return new File(
    [await canvas.convertToBlob({ type })],
    'local-only.' + (type === 'image/png' ? 'png' : 'jpg'),
    { type },
  );
}

const underlay = (screen: Screen) =>
  screen.getByTestId('places-picture').element().querySelector('image');

/** Bypass the picker's type filter and keep even a 20 MB test file inside the browser. */
function pickFile(input: HTMLInputElement, file: File) {
  const data = new DataTransfer();
  data.items.add(file);
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  expect(input.files).toHaveLength(0);
}

async function loadPlan(screen: Screen, type?: string) {
  await expect.element(screen.getByTestId('places-picture')).toBeVisible();
  const file = screen.getByTestId('floor-plan-file');
  const previous = underlay(screen)?.getAttribute('href');
  await userEvent.upload(file, await planFile(type));
  await expect.poll(() => underlay(screen)?.getAttribute('href')).toMatch(/^blob:/);
  await expect.poll(() => underlay(screen)?.getAttribute('href')).not.toBe(previous);
  expect((file.element() as HTMLInputElement).files).toHaveLength(0);
  const image = underlay(screen);
  if (image === null) throw new Error('no picture');
  return image;
}

describe('a floor plan under the drawing', () => {
  usePortalDocument();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fits inside the outline below the rooms, then moves, sizes and turns by keyboard', async () => {
    serve([[DRAFT, withRoom(inventedMap(), 'Office')]]);
    const screen = await open();
    await expect
      .element(screen.getByText(/The picture stays in this browser\. It is not saved or sent\./))
      .toBeVisible();
    const image = await loadPlan(screen);
    const svg = screen.getByTestId('places-picture').element();
    expect(svg.firstElementChild).toBe(image);
    expect(getComputedStyle(image).pointerEvents).toBe('none');
    const level = svg.querySelector('path')?.getBBox();
    expect(image.width.baseVal.value).toBeCloseTo(level?.width ?? 0, 1);
    expect(image.height.baseVal.value).toBeCloseTo(image.width.baseVal.value / 2);
    const original = image.getAttribute('transform');
    const right = screen.getByRole('spinbutton', { name: 'Right (m)' });
    await userEvent.type(right, '{ArrowUp}{ArrowUp}');
    await expect.element(right).toHaveValue('0.2');
    await screen.getByRole('spinbutton', { name: 'Down (m)' }).fill('-3.5');
    const width = screen.getByRole('spinbutton', { name: 'Width (m)' });
    await width.fill('0');
    await expect.element(width).toHaveAttribute('aria-invalid', 'true');
    await width.fill('80');
    await screen.getByRole('spinbutton', { name: 'Rotation (°)' }).fill('30');
    await userEvent.type(screen.getByRole('slider', { name: /Opacity/ }), '{End}');
    const centre = image.transform.baseVal.getItem(0).matrix;
    expect(centre.e).toBeCloseTo(0.2);
    expect(centre.f).toBeCloseTo(-3.5);
    expect(image.transform.baseVal.getItem(1).angle).toBeCloseTo(30);
    expect(image.width.baseVal.value).toBe(80);
    expect(image.height.baseVal.value).toBe(40);
    expect(image.getAttribute('opacity')).toBe('1');
    await expectAccessible('wayfinding places, floor plan controls');
    await screen.getByRole('button', { name: /Increase picture right/ }).click();
    await screen.getByRole('button', { name: 'Fit to level' }).click();
    expect(image.getAttribute('transform')).toBe(original);
    await expect.element(right).toHaveValue('0');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('keeps the opacity control inside the card with wider text on a narrow phone', async () => {
    const { innerWidth, innerHeight } = window;
    try {
      await browserPage.viewport(320, innerHeight);
      serve([[DRAFT, yard()]]);
      const screen = await open();
      await loadPlan(screen);
      const slider = screen.getByRole('slider', { name: /Opacity/ });
      await userEvent.type(slider, '{End}');
      const label = slider.element().closest('label');
      const controls = label?.closest('.tx-places-plan');
      if (!label || !controls) throw new Error('missing floor plan controls');
      label.style.letterSpacing = '0.12em';
      expect(controls.scrollWidth).toBeLessThanOrEqual(controls.clientWidth);
    } finally {
      await browserPage.viewport(innerWidth, innerHeight);
    }
  });

  it('matches picture, map, picture, map with the mouse, even over a place', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    const image = await loadPlan(screen);
    const width = image.width.baseVal.value;
    const match = screen.getByRole('button', { name: 'Match two points' });
    await match.click();
    await press(screen, 'kiosk', -20, 0);
    await expect.element(screen.getByText(/2 of 4/)).toBeVisible();
    await emulateColorScheme('dark');
    try {
      await expectAccessible('wayfinding places, matching a floor plan (dark)');
    } finally {
      await emulateColorScheme(null);
    }
    await press(screen, 'kiosk', 0, 0);
    await press(screen, 'kiosk', 20, 0);
    await expect.element(screen.getByText(/4 of 4/)).toBeVisible();
    await press(screen, 'kiosk', 0, 60);
    await expect.element(screen.getByText('Picture lined up.')).toBeVisible();
    expect(image.width.baseVal.value / width).toBeCloseTo(1.5, 1);
    expect(image.transform.baseVal.getItem(1).angle).toBeCloseTo(90);
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();

    // The next clicks, drag and add belong to the map again.
    await press(screen, 'kiosk', 0, 0);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Visitor kiosk');
    drag(screen, 'kiosk', -12, 0);
    await expect.poll(textOf(screen.getByTestId('places-changes'))).toContain('Position: moved');
    await screen.getByTestId('places-add').click();
    await press(screen, 'kiosk', 24, 0);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('');
    expect(screen.getByTestId('places-changes').getByRole('listitem').elements()).toHaveLength(2);
  });

  it('refuses a miss or points too close on either layer, with a retry and a way out', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    const image = await loadPlan(screen);
    const original = image.getAttribute('transform');
    await screen.getByRole('button', { name: 'Match two points' }).click();
    await screen.getByTestId('places-picture').click({ position: { x: 2, y: 2 } });
    await expect.element(screen.getByText(/Click inside the floor plan/)).toBeVisible();
    for (const dx of [
      [0, 20, 1, 40],
      [0, 20, 40, 21],
    ]) {
      for (const x of dx) await press(screen, 'kiosk', x, 0);
      await expect.element(screen.getByText(/too close together/)).toBeVisible();
      expect(image.getAttribute('transform')).toBe(original);
    }
    await screen.getByRole('button', { name: 'Cancel matching' }).click();
    await expect.element(screen.getByRole('button', { name: 'Match two points' })).toBeVisible();
  });

  it('keeps a picture on each level, hides, replaces and removes it, and releases the rest on leaving', async () => {
    serve([[DRAFT, inventedHall()]]);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const screen = await open();
    const level = screen.getByTestId('places-level');
    await level.selectOptions('G');
    const ground = (await loadPlan(screen)).getAttribute('href');
    await screen.getByRole('spinbutton', { name: 'Right (m)' }).fill('4');
    await screen.getByRole('button', { name: 'Hide picture' }).click();
    expect(underlay(screen)).toBeNull();
    await level.selectOptions('1');
    const upper = (await loadPlan(screen, 'image/jpeg')).getAttribute('href');
    await level.selectOptions('G');
    expect(underlay(screen)).toBeNull();
    await screen.getByRole('button', { name: 'Show picture' }).click();
    expect(underlay(screen)?.getAttribute('href')).toBe(ground);
    await expect.element(screen.getByRole('spinbutton', { name: 'Right (m)' })).toHaveValue('4');
    expect(revoke).not.toHaveBeenCalled();
    const replacement = (await loadPlan(screen)).getAttribute('href');
    expect(revoke.mock.calls).toEqual([[ground]]);
    await screen.getByRole('button', { name: 'Remove picture' }).click();
    expect(underlay(screen)).toBeNull();
    expect(revoke.mock.calls).toEqual([[ground], [replacement]]);
    await level.selectOptions('1');
    expect(underlay(screen)?.getAttribute('href')).toBe(upper);
    await screen.getByRole('link', { name: /Map 1/ }).click();
    await expect.element(screen.getByText(/Landed on/)).toBeVisible();
    expect(revoke.mock.calls).toEqual([[ground], [replacement], [upper]]);
  });

  it('refuses other types, too many bytes, either side over 8192, and unreadable pictures without losing the old one', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    const held = (await loadPlan(screen)).getAttribute('href');
    const input = screen.getByTestId('floor-plan-file').element() as HTMLInputElement;
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const refuse = async (file: File, message: RegExp) => {
      pickFile(input, file);
      await expect
        .poll(() => revoke.mock.calls)
        .toEqual(
          create.mock.results.map((result) => [result.type === 'return' ? result.value : null]),
        );
      await expect.element(screen.getByText(message)).toBeVisible();
      expect(underlay(screen)?.getAttribute('href')).toBe(held);
    };
    for (const type of ['image/svg+xml', 'application/pdf', 'image/webp']) {
      await refuse(new File(['other'], 'wrong', { type }), /Choose a PNG or JPEG picture/);
    }
    const png = { type: 'image/png' };
    await refuse(new File([new Uint8Array(20_000_001)], 'large.png', png), /20 MB or less/);
    await refuse(await planFile('image/png', 8193, 1), /8192 pixels wide or high/);
    await refuse(await planFile('image/jpeg', 1, 8193), /8192 pixels wide or high/);
    await refuse(new File(['<svg/>'], 'renamed.png', png), /could not be read/);
    await refuse(
      new File([new Uint8Array([255, 216, 255])], 'broken.jpg', { type: 'image/jpeg' }),
      /could not be read/,
    );
  });

  it('accepts both limits exactly and fits a tall picture to the height of the level', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    const tall = await planFile('image/png', 32, 8192);
    const exact = new File([tall, new Uint8Array(20_000_000 - tall.size)], 'tall.png', {
      type: tall.type,
    });
    pickFile(screen.getByTestId('floor-plan-file').element() as HTMLInputElement, exact);
    const height = screen
      .getByTestId('places-picture')
      .element()
      .querySelector('path')
      ?.getBBox().height;
    await expect.poll(() => underlay(screen)?.height.baseVal.value).toBeCloseTo(height ?? 0, 1);
  });

  it('discards a late read and clears pictures even if the browser keeps the page for Back', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    const original = (await loadPlan(screen)).getAttribute('href');
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    let finish: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockReturnValueOnce(slow);
    await userEvent.upload(screen.getByTestId('floor-plan-file'), await planFile());
    await expect.poll(() => decode.mock.calls.length).toBe(1);
    const pending = create.mock.results[0];
    if (pending?.type !== 'return') throw new Error('expected a pending picture');
    const latest = (await loadPlan(screen, 'image/jpeg')).getAttribute('href');
    expect(revoke.mock.calls).toEqual([[pending.value], [original]]);
    finish?.();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => {
        resolve();
      }),
    );
    expect(underlay(screen)?.getAttribute('href')).toBe(latest);
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    await expect.poll(() => underlay(screen)).toBeNull();
    expect(revoke.mock.calls).toEqual([[pending.value], [original], [latest]]);
  });

  it('keeps the floor plan private through a real place move and save', async () => {
    serve([[DRAFT, yard()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    // Exercise the real import endpoint and client, stopping only at the browser transport.
    const network = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(sessionFor('editor')))
      .mockResolvedValue(Response.json(wayfindingVersion(3), { status: 201 }));
    const client = createApiClient({ onUnauthenticated: () => undefined });
    await client.loadSession();
    api.importWayfindingVersion.mockImplementation(createEndpoints(client).importWayfindingVersion);
    vi.clearAllMocks();
    const other = [
      vi.spyOn(XMLHttpRequest.prototype, 'send'),
      vi.spyOn(navigator, 'sendBeacon'),
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined),
      vi.spyOn(IDBFactory.prototype, 'open'),
      vi.spyOn(IDBObjectStore.prototype, 'add'),
      vi.spyOn(IDBObjectStore.prototype, 'put'),
      ...(['log', 'warn', 'info', 'error', 'debug'] as const).map((key) => vi.spyOn(console, key)),
    ];
    const address = window.location.href;
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const image = await loadPlan(screen);
    const url = image.getAttribute('href');
    await screen.getByRole('spinbutton', { name: 'Right (m)' }).fill('17.321');
    await screen.getByRole('spinbutton', { name: 'Rotation (°)' }).fill('-34.567');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
    const canLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(canLeave()).toBe(true);
    expect(window.location.href).toBe(address);
    for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    for (const spy of other) expect(spy).not.toHaveBeenCalled();

    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-east').fill('-1');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    expect(canLeave()).toBe(false);
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/Landed on/)).toBeVisible();
    // The first asks how the worker's file is sent, and says nothing of the map.
    expect(network).toHaveBeenCalledTimes(2);
    expect(network.mock.calls[0]).toEqual([
      expect.stringMatching(/wayfindingDrawing\.worker\.ts/),
      { method: 'HEAD', credentials: 'omit', signal: expect.any(AbortSignal) as unknown },
    ]);
    const [path, init] = network.mock.calls[1] ?? [];
    expect(path).toBe(`/api/wayfinding/maps/${WID(101)}/versions?versionsSeen=1`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      [HEADERS.csrf]: sessionFor('editor').csrfToken,
    });
    // Every byte of the JSON is accounted for by a fresh copy with just that one move.
    const expected = checkForEditing(inventedMap()).checked.map;
    const metres = wayfindingMapMetres(expected);
    const places = expected.places.features.map((place) => {
      if (place.properties.ref !== 'kiosk') return place;
      const from = metres.pointOf(place.geometry.coordinates);
      const coordinates = metres.coordinateOf({ ...from, eastM: from.eastM - 1 });
      return { ...place, geometry: { ...place.geometry, coordinates } };
    });
    if (typeof init?.body !== 'string') throw new Error('expected a JSON map');
    expect(JSON.parse(init.body)).toEqual({
      ...expected,
      places: { ...expected.places, features: places },
    });
    for (const spy of other) expect(spy).not.toHaveBeenCalled();
    expect(revoke.mock.calls).toEqual([[url]]);
  });
});

describe('inspecting saved outlines', () => {
  usePortalDocument();

  const box = (west: number, south: number, east: number, north: number) => [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
  const area = (
    ref: string,
    level: string,
    kind: string,
    name: string | null,
    coordinates: number[][][],
    audience = 'public',
  ) => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates },
    properties: { ref, level, kind, name, audience },
  });
  const hall = (hiddenName = 'Finch') => ({
    ...inventedHall(),
    areas: {
      type: 'FeatureCollection',
      features: [
        // The east wall runs through the Cafe mark. The second ring is a cut-out.
        area('G.12', 'G', 'shop', 'Finch', [
          box(135.0001, -30.00035, 135.0004, -29.99995),
          box(135.00018, -30.00025, 135.00032, -30.00012).reverse(),
        ]),
        area('up', '1', 'corridor', 'Walkway', [box(135, -30.0001, 135.0006, -29.9999)]),
        area(
          'G.03',
          'G',
          'shop',
          hiddenName,
          [box(134.9996, -30.00035, 134.9999, -30.0001)],
          'hidden',
        ),
        area('back', 'G', 'room', null, [box(135.0006, -30.0002, 135.001, -29.9999)], 'hidden'),
      ],
    },
  });
  const many = (name = 'Studio') => ({
    ...inventedHall(),
    areas: {
      type: 'FeatureCollection',
      features: ['G', '1'].flatMap((level) =>
        Array.from({ length: 51 }, (_, i) => {
          const x = 13499960 + (i % 10) * 12;
          const y = -3000040 + Math.floor(i / 10) * 12;
          return area(
            `${level}-${String(i + 1)}`,
            level,
            WAYFINDING_V2_AREA_KINDS[i] ?? 'room',
            name,
            [box(x / 1e5, y / 1e5, (x + 8) / 1e5, (y + 8) / 1e5)],
          );
        }),
      ),
    },
  });
  const toggle = (screen: Screen) => screen.getByRole('button', { name: 'Inspect rooms' });
  const panel = (screen: Screen) => screen.getByRole('region', { name: 'Rooms and areas' });
  const search = (screen: Screen) => panel(screen).getByRole('searchbox');
  const row = (screen: Screen, name: RegExp) =>
    panel(screen).getByRole('list').getByRole('button', { name });
  const details = (screen: Screen) => screen.getByTestId('area-details');
  const outline = (screen: Screen) =>
    screen.getByTestId('places-picture').getByTestId('area-outline');
  const cleared = (screen: Screen) => {
    expect(outline(screen).query()).toBeNull();
    expect(details(screen).query()).toBeNull();
    expect(panel(screen).query()?.querySelector('[aria-pressed="true"]') ?? null).toBeNull();
  };
  const inspect = async (screen: Screen, name: RegExp) => {
    await toggle(screen).click();
    await row(screen, name).click();
    await expect.element(outline(screen)).toBeVisible();
  };

  it('opens and closes in Picture even without Level, and distinguishes an empty level', async () => {
    serve([[DRAFT, inventedMap()]]);
    const screen = await open();
    const picture = screen.getByRole('region', { name: 'Picture' });
    await expect
      .element(picture.getByRole('button', { name: 'Inspect rooms' }))
      .toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('places-level').query()).toBeNull();
    expect(panel(screen).query()).toBeNull();
    await toggle(screen).click();
    await expect.element(toggle(screen)).toHaveAttribute('aria-expanded', 'true');
    await expect.element(panel(screen).getByText('No rooms or areas on this level')).toBeVisible();
    await toggle(screen).click();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect.element(toggle(screen)).toHaveFocus();
  });

  it('lists a level in file order, distinguishes duplicate names and counts corners of every ring', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    await toggle(screen).click();
    const level = screen.getByTestId('places-level').element();
    const svg = screen.getByTestId('places-picture').element();
    expect(
      level.compareDocumentPosition(toggle(screen).element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      panel(screen).element().compareDocumentPosition(svg) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect
      .element(panel(screen).getByRole('heading', { name: 'Rooms and areas' }))
      .toBeVisible();
    const rows = panel(screen).getByRole('list').getByRole('button').elements();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAccessibleName('Finch Shop, Ground, G.12');
    expect(rows[1]).toHaveAccessibleName('Finch Shop, Ground, Hidden, G.03');
    expect(rows[2]).toHaveAccessibleName('Unnamed Room, Ground, Hidden, back');

    await row(screen, /G\.12/).click();
    await expect
      .element(details(screen))
      .toMatchTextContent(/Finch.*Shop.*Ground.*G\.12.*Visitors.*8 corners/);
    await expect.element(row(screen, /G\.12/)).toHaveAttribute('aria-pressed', 'true');
    const drawn = () => outline(screen).element().querySelector('path')?.getAttribute('d') ?? '';
    const shop = drawn();
    expect(shop.match(/M/g)).toHaveLength(2);
    expect(svg.querySelector('.tx-places-picture__area')?.getAttribute('d')?.startsWith(shop)).toBe(
      true,
    );
    await row(screen, /G\.03/).click();
    await expect
      .element(details(screen))
      .toMatchTextContent(/Finch.*Shop.*Ground.*G\.03.*Hidden.*4 corners/);
    expect(drawn().match(/M/g)).toHaveLength(1);
    expect(drawn()).not.toBe(shop);
    await row(screen, /Unnamed/).click();
    await expect
      .element(details(screen))
      .toMatchTextContent(/Unnamed.*Room.*Ground.*back.*Hidden.*4 corners/);
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    await panel(screen).getByRole('button', { name: 'Close' }).click();
    await expect.element(toggle(screen)).toHaveFocus();
    cleared(screen);
    await toggle(screen).click();
    cleared(screen);
  });

  it('searches only names and references regardless of case and clears even a still matching choice', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    await inspect(screen, /G\.12/);
    await search(screen).fill('fINch');
    cleared(screen);
    expect(panel(screen).getByRole('listitem').elements()).toHaveLength(2);
    await search(screen).fill('g.03');
    expect(panel(screen).getByRole('listitem').elements()).toHaveLength(1);
    await row(screen, /Hidden, G\.03/).click();
    await search(screen).fill('Shop');
    cleared(screen);
    await expect.element(panel(screen).getByText('No matches')).toBeVisible();
  });

  it('pages all kinds by 50 and starts again on a new search, level or version', async () => {
    serve([
      [DRAFT, many()],
      [PUBLISHED, many('Gallery')],
    ]);
    const screen = await open();
    await toggle(screen).click();
    const rows = () => panel(screen).getByRole('list').getByRole('button').elements();
    const first = () => {
      cleared(screen);
      expect(rows()).toHaveLength(50);
      expect(rows()[0]).toHaveAccessibleName(/-1$/);
      expect(rows()[49]).toHaveAccessibleName(/-50$/);
    };
    const last = async () => {
      await row(screen, /-1$/).click();
      await panel(screen).getByRole('button', { name: 'Next page' }).click();
      cleared(screen);
      expect(rows()).toHaveLength(1);
      await row(screen, /-51$/).click();
      await expect.element(outline(screen)).toBeVisible();
    };
    first();
    const kinds = [
      'Room',
      'Shop',
      'Corridor',
      'Lobby',
      'Toilet',
      'Stairs',
      'Lift',
      'Escalator',
      'Building',
      'Yard',
      'Parking',
      'Other',
    ];
    const listed = rows();
    kinds.forEach((kind, i) => {
      expect(listed[i]).toHaveAccessibleName(`Studio ${kind}, Ground, G-${String(i + 1)}`);
    });
    await last();
    await search(screen).fill('tU');
    first();
    await last();
    await screen.getByTestId('places-level').selectOptions('1');
    first();
    await search(screen).fill('');
    await last();
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.element(row(screen, /Gallery Room, Level 1, 1-1$/)).toBeVisible();
    first();
  });

  it('keeps the choice for a place here and clears it for a place on another level, even on returning', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    await inspect(screen, /G\.12/);
    await choose(screen, /Main entrance/);
    await expect.element(row(screen, /G\.12/)).toHaveAttribute('aria-pressed', 'true');
    await expect.element(outline(screen)).toBeVisible();
    await row(screen, /Unnamed/).click();
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Main entrance');
    await choose(screen, /Library/);
    await expect.element(screen.getByTestId('places-level')).toHaveValue('1');
    cleared(screen);
    expect(panel(screen).getByRole('listitem').elements()).toHaveLength(1);
    await expect.element(row(screen, /Walkway Corridor, Level 1, up/)).toBeVisible();
    await choose(screen, /Cafe/);
    cleared(screen);
  });

  it.each(['newest version', 'lost save found'])(
    'clears on a change of opened document without Start from (%s)',
    async (how) => {
      const original = withRoom(inventedMap(), 'Visitor kiosk');
      serve([[DRAFT, original]]);
      const screen = await open();
      await inspect(screen, /Visitor kiosk/);
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      if (how === 'newest version') {
        api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
        await screen.getByTestId('places-save').click();
        serve([
          [THEIRS, withRoom(inventedMap(), 'New room')],
          [DRAFT, original],
        ]);
        await screen.getByTestId('places-put-on-newest').click();
        await expect.element(row(screen, /New room/)).toBeVisible();
      } else {
        api.importWayfindingVersion.mockImplementationOnce(
          (_id: string, checked: { map: unknown }) => {
            serve([
              [THEIRS, checked.map],
              [DRAFT, original],
            ]);
            return Promise.reject(refused('network_error'));
          },
        );
        await screen.getByTestId('places-save').click();
        await expect.element(row(screen, /Help desk/)).toBeVisible();
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      }
      cleared(screen);
    },
  );

  it('clears when Add a place or Match two points starts, and leaves matching and cancelling alone', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    await inspect(screen, /G\.12/);
    await screen.getByTestId('places-add').click();
    cleared(screen);
    await screen.getByRole('button', { name: 'Cancel' }).click();
    const image = await loadPlan(screen);
    const position = image.getAttribute('transform');
    await row(screen, /G\.03/).click();
    await screen.getByRole('button', { name: 'Match two points' }).click();
    cleared(screen);
    await row(screen, /G\.12/).click();
    await press(screen, 'cafe', 0, 0);
    await expect.element(screen.getByText(/2 of 4/)).toBeVisible();
    await screen.getByRole('button', { name: 'Cancel matching' }).click();
    await expect.element(outline(screen)).toBeVisible();
    expect(image.getAttribute('transform')).toBe(position);
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
  });

  it.each(['lowered role', 'read-only organisation', 'version limit', 'pending save'])(
    'can inspect with a %s',
    async (reason) => {
      const map = hall();
      if (reason === 'version limit') {
        serve(Array.from({ length: 50 }, (_, i) => [wayfindingVersion(100 - i), map] as const));
      } else serve([[DRAFT, map]]);
      const screen = await open(
        true,
        reason === 'read-only organisation' ? LOCKED_LICENCE : ACTIVE_LICENCE,
      );
      await expect.element(screen.getByTestId('places-picture')).toBeVisible();
      if (reason === 'lowered role') await screen.asViewer();
      if (reason === 'version limit')
        await expect.element(screen.getByTestId('places-full')).toBeVisible();
      if (reason === 'pending save') {
        api.importWayfindingVersion.mockReturnValue(new Promise(() => undefined));
        await choose(screen, /Cafe/);
        await screen.getByTestId('place-code').fill('C1');
        await screen.getByTestId('places-save').click();
        await expect
          .element(screen.getByTestId('place-editor'))
          .toHaveAttribute('aria-busy', 'true');
      }
      await inspect(screen, /Unnamed/);
      await expect.element(details(screen)).toMatchTextContent(/Unnamed.*Hidden.*4 corners/);
      if (reason !== 'pending save')
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    },
  );

  it('keeps a pending rename out of the list of rooms and makes the same requests, checks and save either way', async () => {
    const save = async (inspecting: boolean) => {
      vi.clearAllMocks();
      serve([[DRAFT, withRoom(inventedMap(), 'Visitor kiosk')]]);
      api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(3));
      const screen = await open();
      if (inspecting) {
        await inspect(screen, /Visitor kiosk/);
        await search(screen).fill('KIOSK');
        await row(screen, /Visitor kiosk/).click();
        await expect.element(screen.getByTestId('places-save-state')).toHaveTextContent('Saved');
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
        expect(checkDraft).not.toHaveBeenCalled();
      }
      await choose(screen, /Visitor kiosk/);
      await screen.getByTestId('place-name').fill('Help desk');
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      if (inspecting) {
        await expect
          .element(
            panel(screen).getByText(
              'Names are as in the version you opened, and of a new room as you gave it. Choose a room to see what your changes make of it.',
            ),
          )
          .toBeVisible();
        await expect.element(details(screen)).toMatchTextContent(/Visitor kiosk.*Room.*Ground/);
        await expect.element(row(screen, /Visitor kiosk/)).toBeVisible();
        await expect
          .element(screen.getByTestId('area-draft'))
          .toHaveTextContent('With your changes: Help desk, Visitors');
        await panel(screen).getByRole('button', { name: 'Clear choice' }).click();
        await row(screen, /Visitor kiosk/).click();
        // Past the 300 ms pause that would start another check of the pending edit.
        await new Promise((done) => setTimeout(done, 350));
      }
      await screen.getByTestId('places-save').click();
      await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
      const [, checked] = api.importWayfindingVersion.mock.lastCall as [string, { map: unknown }];
      expect(checked.map).toMatchObject({
        areas: { features: [{ properties: { name: 'Help desk' } }] },
      });
      // Once as the typing paused, and once more for what is sent.
      expect(checkDraft).toHaveBeenCalledTimes(2);
      // StrictMode runs the initial read twice. Only the explicit save writes.
      for (const [name, request] of Object.entries(api)) {
        expect(request, name).toHaveBeenCalledTimes(
          request === api.importWayfindingVersion ? 1 : 2,
        );
      }
      await screen.unmount();
      return JSON.stringify(checked.map);
    };
    const without = await save(false);
    expect(await save(true)).toBe(without);
  });

  it('renders a hidden name as text only, away from addresses, test ids and logs', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    serve([[DRAFT, hall(hostile)]]);
    const address = window.location.href;
    const logs = (['log', 'warn', 'info', 'error', 'debug'] as const).map((key) =>
      vi.spyOn(console, key),
    );
    try {
      const screen = await open();
      await inspect(screen, /onerror/);
      await expect.element(row(screen, /onerror/)).toMatchTextContent(hostile);
      await expect.element(details(screen)).toMatchTextContent(hostile);
      expect(screen.container.querySelector('img, [data-testid*="onerror"]')).toBeNull();
      expect(window.location.href).toBe(address);
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally {
      for (const log of logs) log.mockRestore();
    }
  });

  const tabTo = async (target: Locator) => {
    await expect.element(target).toBeVisible();
    for (let n = 0; n < 25 && document.activeElement !== target.element(); n++)
      await userEvent.tab();
    await expect.element(target).toHaveFocus();
  };
  const key = (target: Locator, keys: string) => userEvent.type(target, keys, { skipClick: true });

  it('opens, searches, chooses, clears and closes with the keyboard, giving the search its first Escape', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    const button = toggle(screen);
    await tabTo(button);
    await key(button, '{Enter}');
    await expect.element(button).toHaveFocus();
    const field = search(screen);
    await tabTo(field);
    await key(field, 'g.03{Escape}');
    await expect.element(field).toHaveValue('');
    await expect.element(field).toHaveFocus();
    await key(field, 'g.03');
    const shop = row(screen, /G\.03/);
    await tabTo(shop);
    await key(shop, '{Enter}');
    await expect.element(shop).toHaveFocus();
    await expect.element(outline(screen)).toBeVisible();
    const clear = panel(screen).getByRole('button', { name: 'Clear choice' });
    await tabTo(clear);
    await key(clear, '{Enter}');
    cleared(screen);
    await expect.element(shop).toHaveFocus();
    await key(shop, '{Enter}{Escape}');
    await expect.element(button).toHaveFocus();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    cleared(screen);
  });

  it('lets a page arrow dismiss its tooltip on the first Escape', async () => {
    serve([[DRAFT, many()]]);
    const screen = await open();
    await toggle(screen).click();
    const next = panel(screen).getByRole('button', { name: 'Next page' });
    await tabTo(next);
    const tooltip = () => panel(screen).element().querySelector(':popover-open')?.textContent;
    await expect.poll(tooltip).toBe('Next page');
    await key(next, '{Escape}');
    await expect.poll(tooltip).toBeUndefined();
    await expect.element(next).toHaveFocus();
    await key(next, '{Escape}');
    await expect.element(toggle(screen)).toHaveFocus();
    await expect.element(panel(screen)).not.toBeInTheDocument();
  });

  it('keeps long names, details and page controls inside a narrow phone', async () => {
    const { innerWidth, innerHeight } = window;
    try {
      await browserPage.viewport(320, innerHeight);
      serve([[DRAFT, many('A'.repeat(120))]]);
      const screen = await open();
      await inspect(screen, /G-1$/);
      for (const element of [panel(screen), row(screen, /G-1$/), details(screen)]) {
        expect(element.element().scrollWidth).toBeLessThanOrEqual(element.element().clientWidth);
      }
      expect(panel(screen).element().getBoundingClientRect().right).toBeLessThanOrEqual(
        window.innerWidth,
      );
    } finally {
      await browserPage.viewport(innerWidth, innerHeight);
    }
  });

  it('leaves zoom and pan alone and lets a click and a finger drag reach the place on the outline', async () => {
    serve([[DRAFT, hall()]]);
    const screen = await open();
    const picture = screen.getByTestId('places-picture');
    await screen.getByTestId('places-zoom-in').click();
    const zoomed = picture.element().getAttribute('viewBox');
    await userEvent.dragAndDrop(picture, picture, {
      sourcePosition: { x: 50, y: 50 },
      targetPosition: { x: 75, y: 65 },
    });
    const before = picture.element().getAttribute('viewBox');
    expect(before).not.toBe(zoomed);
    await inspect(screen, /G\.12/);
    expect(picture.element().getAttribute('viewBox')).toBe(before);
    await press(screen, 'cafe', 0, 0);
    await expect.element(screen.getByTestId('place-name')).toHaveValue('Cafe');
    await expect.element(outline(screen)).toBeVisible();
    await withTouch(async () => {
      const [x, y] = markAt(screen, 'cafe');
      await touch([x, y], [x - 10, y], [x - 20, y]);
      await expect
        .poll(textOf(screen.getByTestId('places-changes')))
        .toMatch(/Position: moved .* west/);
    });
    await panel(screen).getByRole('button', { name: 'Clear choice' }).click();
    await press(screen, 'cafe', -30, 30);
    cleared(screen);
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`shows a contrasting, non-interactive outline over a floor plan (${scheme})`, async () => {
      serve([[DRAFT, hall()]]);
      await emulateColorScheme(scheme);
      try {
        const screen = await open();
        await loadPlan(screen);
        await userEvent.type(screen.getByRole('slider', { name: /Opacity/ }), '{End}');
        await toggle(screen).click();
        await expectAccessible(`page wayfinding places, saved outlines open (${scheme})`);
        await row(screen, /G\.12/).click();
        await expect.element(outline(screen)).toBeVisible();
        await expectAccessible(`page wayfinding places, saved outlines chosen (${scheme})`);
        const [edge, line] = outline(screen).element().querySelectorAll('path');
        if (!edge || !line) throw new Error('expected a line with a contrasting edge');
        expect(edge.getAttribute('d')).toEqual(line.getAttribute('d'));
        for (const path of [edge, line]) {
          const style = getComputedStyle(path);
          expect(style.pointerEvents).toBe('none');
          expect(style.fill).toBe('none');
          expect(style.vectorEffect).toBe('non-scaling-stroke');
        }
        const outer = getComputedStyle(edge);
        const inner = getComputedStyle(line);
        expect(inner.strokeDasharray).not.toBe('none');
        expect(parseFloat(outer.strokeWidth)).toBeGreaterThan(parseFloat(inner.strokeWidth));
        expect(parseFloat(inner.strokeWidth)).toBeGreaterThan(1);
        const a = parseColour(outer.stroke);
        const b = parseColour(inner.stroke);
        if (!a || !b) throw new Error('expected two stroke colours');
        expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(3);
      } finally {
        await emulateColorScheme(null);
      }
    });
  }
});

describe('changing a room', () => {
  usePortalDocument();

  type Room = { readonly name?: string | null; readonly audience?: string; readonly kind?: string };
  /** The yard with its kiosk, called “Collection”, in a room. */
  const yardWith = (room: Room = {}, kiosk: 'public' | 'hidden' = 'public') => {
    const map = withRoom(
      yard({ kiosk: { name: 'Collection', audience: kiosk } }) as never,
      'Key cupboard',
    );
    const { features } = map['areas'] as { features: { properties: object }[] };
    Object.assign(features[0]!.properties, room);
    return map;
  };
  const shown = { audience: 'public' };
  const hidden = { audience: 'hidden' };
  const saved = () => {
    const [, checked] = api.importWayfindingVersion.mock.lastCall as [
      string,
      { map: { areas: { features: { properties: Record<string, unknown> }[] } } },
    ];
    return checked.map.areas.features[0]?.properties;
  };
  const inspect = async (screen: Screen) => {
    await screen.getByRole('button', { name: 'Inspect rooms' }).click();
    await screen
      .getByRole('region', { name: 'Rooms and areas' })
      .getByRole('list')
      .getByRole('button')
      .click();
  };
  const dialog = (screen: Screen) => screen.getByTestId('places-room');
  const who = (screen: Screen, name: 'Visitors' | 'Hidden') =>
    dialog(screen).getByRole('radio', { name });
  const change = async (screen: Screen, to: { name?: string; who?: 'Visitors' | 'Hidden' }) => {
    await screen.getByTestId('area-change').click();
    if (to.name !== undefined) await screen.getByTestId('places-room-name').fill(to.name);
    if (to.who !== undefined) await who(screen, to.who).click({ force: true });
    await screen.getByTestId('places-room-apply').click();
    await expect.element(dialog(screen)).not.toBeVisible();
  };
  const question = (screen: Screen) => screen.getByTestId('places-room-returns');
  const answer = async (screen: Screen, which: 'confirm' | 'cancel' | 'other') => {
    await expect.element(question(screen)).toBeVisible();
    await held();
    await screen.getByTestId(`places-room-returns-${which}`).click();
    await expect.element(question(screen)).not.toBeVisible();
  };
  const changes = (screen: Screen) => textOf(screen.getByTestId('places-changes'));
  const save = async (screen: Screen) => {
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
  };

  it('hides and renames at once with nothing to ask, and shows the draft when opened again', async () => {
    serve([[DRAFT, yardWith(shown)]]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: ' Finch ', who: 'Hidden' });
    await expect.element(question(screen)).not.toBeVisible();
    await expect.poll(changes(screen)).toContain('Room name: Key cupboard → Finch');
    expect(changes(screen)()).toContain('Who sees this room: Visitors → Hidden');
    await expect
      .element(screen.getByTestId('area-draft'))
      .toHaveTextContent('With your changes: Finch, Hidden');
    await screen.getByTestId('area-change').click();
    await expect.element(screen.getByTestId('places-room-name')).toHaveValue('Finch');
    await expect.element(who(screen, 'Hidden')).toBeChecked();
    // Closed without Apply, what was typed is no change.
    await screen.getByTestId('places-room-name').fill('Kite');
    await dialog(screen).getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(changes(screen)).toContain('Finch');
    await screen.getByTestId('area-change').click();
    await expect.element(screen.getByTestId('places-room-name')).toHaveValue('Finch');
    await dialog(screen).getByRole('button', { name: 'Cancel' }).click();
    await save(screen);
    expect(saved()).toMatchObject({ ref: 'room', name: 'Finch', audience: 'hidden', kind: 'room' });
  });

  it('T24: shows a hidden room only after its name was read, with Cancel in focus', async () => {
    serve([[DRAFT, yardWith(hidden)]]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { who: 'Visitors' });
    await expect
      .poll(textOf(question(screen)))
      .toContain('Visitors would see the room “Key cupboard” (Ground).');
    await expect.poll(focused).toBe('places-room-returns-cancel');
    expect(textOf(screen.getByTestId('places-room-returns-confirm'))()).toBe(
      'Show it with this room name',
    );
    expect(screen.getByTestId('places-room-returns-other').query()).toBeNull();
    await answer(screen, 'cancel');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await change(screen, { who: 'Visitors' });
    await answer(screen, 'confirm');
    await expect
      .poll(changes(screen))
      .toContain('Room “Key cupboard” (Ground). Who sees this room: Hidden → Visitors');
    // The same yes is not asked for again, and another name is.
    await change(screen, {});
    await expect.element(question(screen)).not.toBeVisible();
    await change(screen, { name: 'Finch' });
    await expect.poll(textOf(question(screen))).toContain('the room “Finch” (Ground)');
    await answer(screen, 'confirm');
    await save(screen);
    expect(saved()).toMatchObject({ name: 'Finch', audience: 'public' });
  });

  it('T24: asks before visitors see another name, and not before they see none', async () => {
    serve([[DRAFT, yardWith(shown)]]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: '' });
    await expect.element(question(screen)).not.toBeVisible();
    await expect.poll(changes(screen)).toContain('Room name: Key cupboard → none');
    await change(screen, { name: 'Staff safe' });
    await expect
      .poll(textOf(question(screen)))
      .toContain('the name “Staff safe” on the room “Key cupboard” (Ground)');
    expect(textOf(question(screen))()).toContain('Show this room name to visitors?');
    expect(textOf(screen.getByTestId('places-room-returns-confirm'))()).toBe('Show this room name');
    await answer(screen, 'cancel');
    await expect.poll(changes(screen)).toContain('→ none');
  });

  it('T24: shows a place and its room with the name cleared, as one change to undo', async () => {
    serve([[DRAFT, yardWith(hidden, 'hidden')]]);
    const screen = await open();
    const show = async () => {
      await choose(screen, /Collection/);
      await screen
        .getByTestId('place-fields')
        .getByRole('radio', { name: 'Visitors' })
        .click({ force: true });
      await expect.element(question(screen)).toBeVisible();
    };
    await show();
    await expect.poll(focused).toBe('places-room-returns-cancel');
    expect(textOf(screen.getByTestId('places-room-returns-other'))()).toBe(
      'Clear room name and show both',
    );
    await answer(screen, 'other');
    await expect.poll(changes(screen)).toContain('Undone with “Collection” as well.');
    expect(screen.getByRole('button', { name: /^Undo (?!all)/ }).elements()).toHaveLength(2);
    // By itself, the name comes back, so it is asked about again.
    await screen.getByRole('button', { name: /^Undo room name/ }).click();
    await expect.poll(textOf(question(screen))).toContain('the room “Key cupboard”');
    await answer(screen, 'cancel');
    await expect.poll(changes(screen)).toContain('→ none');
    await screen.getByRole('button', { name: /^Undo who sees it/ }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    // Shown again, it is asked again.
    await show();
    await answer(screen, 'other');
    await save(screen);
    expect(saved()).toMatchObject({ name: null, audience: 'public' });
  });

  it('T24: keeps a room hidden whose place is hidden after it, and waits for the choice', async () => {
    serve([[DRAFT, yardWith(hidden)]]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { who: 'Visitors' });
    await answer(screen, 'confirm');
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Hidden' })
      .click({ force: true });
    await expect
      .element(screen.getByTestId('places-refusals'))
      .toMatchTextContent(
        /off the visitors’ map, but leave the room “Key cupboard” \(Ground\) on it/,
      );
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
    // The room chosen does not say otherwise.
    const draft = textOf(screen.getByTestId('area-draft'));
    expect(draft()).toBe('Your change of this room waits. See “Before you save”.');
    const keep = screen.getByRole('button', { name: /^Keep my change/ });
    await keep.click();
    await expect
      .poll(textOf(question(screen)))
      .toContain('Its place “Collection” would not be shown.');
    await answer(screen, 'cancel');
    await expect.element(keep).toBeVisible();
    await keep.click();
    await answer(screen, 'confirm');
    await expect.element(keep).not.toBeInTheDocument();
    await expect.poll(focused).toBe('places-draft');
    expect(draft()).toBe('With your changes: Key cupboard, Visitors');
    await save(screen);
    expect(saved()).toMatchObject({ name: 'Key cupboard', audience: 'public' });
  });

  it('T24: hides both when a place is hidden again after its room was left without it', async () => {
    serve([[DRAFT, yardWith({ ...shown, name: 'Collection' })]]);
    const screen = await open();
    await inspect(screen);
    await choose(screen, /Collection/);
    const hide = () =>
      screen
        .getByTestId('place-fields')
        .getByRole('radio', { name: 'Hidden' })
        .click({ force: true });
    await hide();
    await expect.poll(changes(screen)).toContain('Visitors → Hidden');
    await change(screen, { who: 'Visitors' });
    await expect
      .poll(textOf(question(screen)))
      .toContain('Visitors would still see the room “Collection” (Ground).');
    await answer(screen, 'confirm');
    await screen.getByRole('button', { name: /^Undo who sees it/ }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await hide();
    await expect.poll(changes(screen)).toContain('Visitors → Hidden');
    await expect.element(question(screen)).not.toBeVisible();
    await save(screen);
    expect(saved()).toMatchObject({ audience: 'hidden' });
  });

  it('T24: asks again on another version, where the yes given on the first was not to this', async () => {
    serve([
      [DRAFT, yardWith(hidden, 'hidden')],
      [PUBLISHED, yardWith(hidden)],
    ]);
    const screen = await open();
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await answer(screen, 'confirm');
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(screen.getByTestId('places-start-from')).toBeEnabled();
    await inspect(screen);
    await change(screen, { who: 'Visitors' });
    await expect
      .poll(textOf(question(screen)))
      .toContain('Visitors would see the room “Key cupboard” (Ground).');
  });

  it('closes the window for a room alone with Escape, and goes back to its button', async () => {
    serve([[DRAFT, yardWith(shown)]]);
    const screen = await open();
    await inspect(screen);
    const button = screen.getByTestId('area-change');
    await button.click();
    await userEvent.type(screen.getByTestId('places-room-name'), '{Escape}');
    await expect.element(dialog(screen)).not.toBeVisible();
    await expect.element(button).toHaveFocus();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('puts a change on a newer version, and waits where that room is another one there', async () => {
    serve([[DRAFT, yardWith(shown)]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await inspect(screen);
    await change(screen, { who: 'Hidden' });
    await choose(screen, /Collection/);
    await screen.getByTestId('place-code').fill('K1');
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, yardWith({ ...shown, name: 'Finch' })],
      [DRAFT, yardWith(shown)],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect
      .element(screen.getByTestId('places-refusals'))
      .toMatchTextContent(/In this version the room “Finch” \(Ground\) is not as it was/);
    await expect.poll(changes(screen)).toContain('K1');
    await screen.getByRole('button', { name: /^Keep my change/ }).click();
    // The button goes with the wait.
    await expect.poll(focused).toBe('places-draft');
    await expect.element(screen.getByTestId('places-refusals')).not.toBeInTheDocument();
    await save(screen);
    // Their name stays: only what was changed here is set.
    expect(saved()).toMatchObject({ name: 'Finch', audience: 'hidden' });
  });

  it('settles a change whose save went through though its answer was lost', async () => {
    serve([[DRAFT, yardWith(shown)]]);
    api.importWayfindingVersion.mockImplementationOnce((_id: string, checked: { map: unknown }) => {
      serve([
        [THEIRS, checked.map],
        [DRAFT, yardWith(shown)],
      ]);
      return Promise.reject(refused('network_error'));
    });
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: '', who: 'Hidden' });
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(api.importWayfindingVersion).toHaveBeenCalledTimes(1);
  });

  it.each(['found again', 'opened as the newest'])(
    'T24: starts afresh from a save whose answer was lost, once it is %s',
    async (how) => {
      serve([[DRAFT, yardWith(hidden)]]);
      const screen = await open();
      await inspect(screen);
      await change(screen, { who: 'Visitors' });
      await answer(screen, 'confirm');
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      let kept: unknown;
      api.importWayfindingVersion.mockImplementationOnce((_id: string, sure: { map: unknown }) => {
        kept = sure.map;
        if (how === 'found again')
          serve([
            [THEIRS, kept],
            [DRAFT, yardWith(hidden)],
          ]);
        return Promise.reject(refused('network_error'));
      });
      await screen.getByTestId('places-save').click();
      if (how !== 'found again') {
        await expect
          .element(screen.getByText(/did not show that it went through/))
          .toBeInTheDocument();
        serve([
          [THEIRS, kept],
          [DRAFT, yardWith(hidden)],
        ]);
        api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
        await screen.getByTestId('places-save').click();
        await screen.getByTestId('places-put-on-newest').click();
      }
      await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
      await choose(screen, /Collection/);
      const see = (name: string) =>
        screen.getByTestId('place-fields').getByRole('radio', { name }).click({ force: true });
      await see('Hidden');
      await expect.poll(changes(screen)).toContain('Visitors → Hidden');
      // The room is a public one of this version, which this change alone would leave so.
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      expect(screen.getByTestId('places-refusals').query()).toBeNull();
    },
  );

  it.each(['late', 'never'])(
    'T24: loses no hide when a save with no answer arrives %s, and other versions were opened',
    async (when) => {
      const first = yardWith(shown);
      serve([
        [DRAFT, first],
        [PUBLISHED, first],
      ]);
      api.importWayfindingVersion.mockRejectedValueOnce(refused('network_error'));
      const screen = await open();
      await inspect(screen);
      await change(screen, { name: when === 'late' ? 'Finch' : 'Key cupboard', who: 'Hidden' });
      await choose(screen, /Collection/);
      await screen.getByTestId('place-code').fill('K1');
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      await screen.getByTestId('places-save').click();
      await expect
        .element(screen.getByText(/did not show that it went through/))
        .toBeInTheDocument();
      const from = screen.getByTestId('places-start-from');
      await from.selectOptions(PUBLISHED.id);
      await expect.element(from).toHaveValue(PUBLISHED.id);
      await expect.element(from).toBeEnabled();
      // The member's own save, or another member's version that hides the room as well.
      serve([
        [THEIRS, yardWith({ ...hidden, name: when === 'late' ? 'Finch' : 'Key cupboard' })],
        [DRAFT, first],
        [PUBLISHED, first],
      ]);
      api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      await screen.getByTestId('places-save').click();
      await screen.getByTestId('places-put-on-newest').click();
      await expect.element(from).toHaveValue(THEIRS.id);
      await expect.element(from).toBeEnabled();
      await expect.poll(changes(screen)).toContain('K1');
      expect(changes(screen)()).not.toContain('Room');
      // Back on the version from before, the hide is there and waits to be chosen again.
      await from.selectOptions(PUBLISHED.id);
      await expect.poll(changes(screen)).toContain('Who sees this room: Visitors → Hidden');
      await screen.getByRole('button', { name: /^Keep my change/ }).click();
      await save(screen);
      expect(saved()).toMatchObject({ audience: 'hidden' });
    },
  );

  /**
   * Saves, and the answer is lost; "Put my changes on the newest version" then opens `newest`, and
   * the page can go back to the version both began on.
   */
  const lostThenNewest = async (
    screen: Screen,
    first: ReturnType<typeof yardWith>,
    newest: ReturnType<typeof yardWith>,
  ) => {
    const saveButton = screen.getByTestId('places-save');
    const from = screen.getByTestId('places-start-from');
    api.importWayfindingVersion.mockRejectedValueOnce(refused('network_error'));
    await expect.element(saveButton).not.toHaveAttribute('aria-disabled');
    await saveButton.click();
    await expect.element(screen.getByText(/did not show that it went through/)).toBeInTheDocument();
    serve([
      [THEIRS, newest],
      [DRAFT, first],
      [PUBLISHED, first],
    ]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    await saveButton.click();
    await screen.getByTestId('places-put-on-newest').click();
    await expect.element(from).toHaveValue(THEIRS.id);
    await expect.element(from).toBeEnabled();
    return from;
  };

  it('T24: loses no hide to a cancel once a lost save was looked for on another version', async () => {
    const first = yardWith(shown);
    serve([
      [DRAFT, first],
      [PUBLISHED, first],
    ]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: 'Mine', who: 'Hidden' });
    await choose(screen, /Collection/);
    await screen.getByTestId('place-code').fill('K1');
    const from = await lostThenNewest(screen, first, yardWith({ ...hidden, name: 'Store 7' }));
    await from.selectOptions(PUBLISHED.id);
    await expect.element(from).toHaveValue(PUBLISHED.id);
    await expect.element(from).toBeEnabled();
    await expect.element(question(screen)).not.toBeVisible();
    await expect.poll(changes(screen)).toContain('Who sees this room: Visitors → Hidden');
    await save(screen);
    expect(saved()).toMatchObject({ name: 'Mine', audience: 'hidden' });
  });

  it('T24: brings no name back that was taken away, once a lost save was found', async () => {
    const first = yardWith(shown);
    serve([
      [DRAFT, first],
      [PUBLISHED, first],
    ]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: '' });
    await choose(screen, /Collection/);
    await screen.getByTestId('place-code').fill('K1');
    const from = await lostThenNewest(screen, first, yardWith({ ...shown, name: null }));
    expect(changes(screen)()).not.toContain('Room name');
    await from.selectOptions(PUBLISHED.id);
    await expect.poll(changes(screen)).toContain('Room name: Key cupboard →');
    await expect.element(screen.getByTestId('places-refusals')).toBeVisible();
    await screen.getByRole('button', { name: /^Keep my change/ }).click();
    await save(screen);
    expect(saved()).toMatchObject({ name: null, audience: 'public' });
  });

  it.each(['was lost', 'was found again', 'was found as the newest'])(
    'keeps a room name that another member’s version has too when no save %s',
    async (how) => {
      const first = yardWith(shown);
      const twice = yardWith({ ...shown, name: 'Finch' });
      serve([
        [DRAFT, first],
        [PUBLISHED, first],
      ]);
      const screen = await open();
      await inspect(screen);
      const from = screen.getByTestId('places-start-from');
      if (how !== 'was lost') {
        // An earlier save, of the code alone, that is found: it is lost no more.
        const coded = yardWith(shown);
        const { features } = coded['places'] as {
          features: { properties: Record<string, unknown> }[];
        };
        features.find(({ properties }) => properties['ref'] === 'kiosk')!.properties['code'] = 'K1';
        await choose(screen, /Collection/);
        await screen.getByTestId('place-code').fill('K1');
        if (how === 'was found as the newest') await lostThenNewest(screen, first, coded);
        else {
          api.importWayfindingVersion.mockImplementationOnce(() => {
            serve([
              [THEIRS, coded],
              [DRAFT, first],
              [PUBLISHED, first],
            ]);
            return Promise.reject(refused('network_error'));
          });
          await expect
            .element(screen.getByTestId('places-save'))
            .not.toHaveAttribute('aria-disabled');
          await screen.getByTestId('places-save').click();
        }
        await expect.element(from).toHaveValue(THEIRS.id);
        await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
        // Another version has no room chosen.
        await screen
          .getByRole('region', { name: 'Rooms and areas' })
          .getByRole('list')
          .getByRole('button')
          .click();
      }
      await change(screen, { name: 'Finch' });
      await answer(screen, 'confirm');
      await expect.poll(changes(screen)).toContain('→ Finch');
      api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
      await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
      await screen.getByTestId('places-save').click();
      serve([
        [NEXT, twice],
        [DRAFT, first],
        [PUBLISHED, first],
        ...(how === 'was lost' ? [] : [[THEIRS, first] as const]),
      ]);
      await screen.getByTestId('places-put-on-newest').click();
      await expect.element(from).toHaveValue(NEXT.id);
      await expect.element(from).toBeEnabled();
      await from.selectOptions(PUBLISHED.id);
      await answer(screen, 'confirm');
      await expect.poll(changes(screen)).toContain('Room name: Key cupboard → Finch');
    },
  );

  it('T24: a yes on a newer version is to the draft without what a lost save made', async () => {
    const first = yardWith(shown, 'hidden');
    const newest = yardWith({ ...shown, name: 'Finch' }, 'hidden');
    const { features } = newest['areas'] as { features: { properties: object }[] };
    const safe = structuredClone(features[0]!);
    Object.assign(safe.properties, { ref: 'safe', name: 'Safe', audience: 'hidden' });
    features.push(safe);
    serve([
      [DRAFT, first],
      [PUBLISHED, first],
    ]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { name: 'Finch' });
    await answer(screen, 'confirm');
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    const from = await lostThenNewest(screen, first, newest);
    await expect.poll(textOf(question(screen))).toContain('the room “Safe” (Ground)');
    await answer(screen, 'confirm');
    await expect.poll(changes(screen)).toContain('Hidden → Visitors');
    await from.selectOptions(PUBLISHED.id);
    await expect.element(from).toHaveValue(PUBLISHED.id);
    await expect.element(from).toBeEnabled();
    expect(changes(screen)()).toContain('Hidden → Visitors');
    expect(changes(screen)()).not.toContain('Room name');
  });

  it('T24: asks again about a room on an older version once a lost save was found', async () => {
    const first = yardWith(hidden, 'hidden');
    serve([
      [DRAFT, first],
      [PUBLISHED, first],
    ]);
    api.importWayfindingVersion.mockImplementationOnce((_id: string, sure: { map: unknown }) => {
      serve([
        [THEIRS, sure.map],
        [DRAFT, first],
        [PUBLISHED, first],
      ]);
      return Promise.reject(refused('network_error'));
    });
    const screen = await open();
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await answer(screen, 'confirm');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    const from = screen.getByTestId('places-start-from');
    await expect.element(from).toBeEnabled();
    await from.selectOptions(PUBLISHED.id);
    await expect.poll(textOf(question(screen))).toContain('the room “Key cupboard” (Ground)');
  });

  describe('a press that was meant for the window before the question', () => {
    const { innerWidth, innerHeight } = window;
    afterEach(() => browserPage.viewport(innerWidth, innerHeight));
    /** The window for the hidden room on a phone, with “Visitors” chosen in it. */
    const ready = async () => {
      await browserPage.viewport(390, 800);
      serve([[DRAFT, yardWith(hidden)]]);
      const screen = await open();
      await inspect(screen);
      await screen.getByTestId('area-change').click();
      await who(screen, 'Visitors').click({ force: true });
      const box = screen.getByTestId('places-room-apply').element().getBoundingClientRect();
      return { screen, at: [box.left + box.width / 2, box.top + box.height / 2] as const };
    };
    const unanswered = async (screen: Screen) => {
      await held();
      // An Enter that comes later is a no too, wherever the press before it fell.
      await expect.element(screen.getByTestId('places-room-returns-cancel')).toHaveFocus();
      await expect.element(question(screen)).toBeVisible();
      await expect.element(screen.getByTestId('places-no-changes')).toBeInTheDocument();
    };

    it('T24: is no answer to it on a phone: a double click on Apply', async () => {
      const { screen } = await ready();
      await screen.getByTestId('places-room-apply').dblClick();
      await expect.element(question(screen)).toBeVisible();
      for (const button of question(screen).getByRole('button').elements()) {
        expect(button.getAttribute('aria-disabled')).toBeNull();
      }
      await unanswered(screen);
      // Then each answer is taken.
      await answer(screen, 'cancel');
      // Nor is it one when the question comes a second time.
      await screen.getByTestId('area-change').click();
      await who(screen, 'Visitors').click({ force: true });
      await screen.getByTestId('places-room-apply').dblClick();
      await expect.element(question(screen)).toBeVisible();
      await unanswered(screen);
      await answer(screen, 'confirm');
      await expect.poll(changes(screen)).toContain('Hidden → Visitors');
    });

    it('T24: nor are a second and a third tap', async () => {
      const { screen, at } = await ready();
      await withTouch(async () => {
        for (let n = 0; n < 3; n++) await touch(at);
      });
      await unanswered(screen);
    });

    it('T24: nor is a press that begins in that time and ends after it', async () => {
      const { screen } = await ready();
      const yes = screen.getByTestId('places-room-returns-confirm');
      (screen.getByTestId('places-room-apply').element() as HTMLElement).click();
      await expect.element(question(screen)).toBeVisible();
      const press = (event: Event) => yes.element().dispatchEvent(event);
      press(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      await held();
      expect(press(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
      press(new PointerEvent('click', { bubbles: true, pointerId: 1 }));
      await unanswered(screen);
      // Of a press that made no click, as of a scroll, a key and a screen reader know nothing.
      (yes.element() as HTMLElement).focus();
      await userEvent.type(yes, '{Enter}', { skipClick: true });
      await expect.poll(changes(screen)).toContain('Hidden → Visitors');
    });

    it('T24: nor is a finger that lay there before the question and is lifted late', async () => {
      const { screen } = await ready();
      const yes = screen.getByTestId('places-room-returns-confirm');
      const press = (event: Event) => yes.element().dispatchEvent(event);
      (screen.getByTestId('places-room-apply').element() as HTMLElement).click();
      await expect.element(question(screen)).toBeVisible();
      await held();
      // The question never saw it come down, and Safari gives the click another number.
      expect(press(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
      press(new PointerEvent('click', { bubbles: true, pointerId: 1 }));
      press(new PointerEvent('click', { bubbles: true, pointerId: 0 }));
      await unanswered(screen);
      // A press that begins later is an answer, and its text can be selected.
      press(new PointerEvent('pointerdown', { bubbles: true, pointerId: 0 }));
      expect(press(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(true);
      press(new PointerEvent('click', { bubbles: true, pointerId: 1 }));
      await expect.poll(changes(screen)).toContain('Hidden → Visitors');
    });

    it('takes the click of a screen reader, which has no finger, once the question has stood', async () => {
      const { screen } = await ready();
      (screen.getByTestId('places-room-apply').element() as HTMLElement).click();
      await expect.element(question(screen)).toBeVisible();
      await held();
      (screen.getByTestId('places-room-returns-confirm').element() as HTMLElement).click();
      await expect.poll(changes(screen)).toContain('Hidden → Visitors');
    });

    it.each([0, 250])('T24: nor is a second tap %i ms after the first', async (gap) => {
      const { screen, at } = await ready();
      await withTouch(async () => {
        await touch(at);
        if (gap > 0) await new Promise((done) => setTimeout(done, gap));
        await touch(at);
      });
      await unanswered(screen);
    });

    it('nor is Enter pressed twice in the name, or held down', async () => {
      const { screen } = await ready();
      await userEvent.type(screen.getByTestId('places-room-name'), ' 2{Enter}{Enter}');
      await unanswered(screen);
      const cancel = screen.getByTestId('places-room-returns-cancel');
      await expect.element(cancel).toHaveFocus();
      const repeat = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat: true,
        bubbles: true,
        cancelable: true,
      });
      expect(cancel.element().dispatchEvent(repeat)).toBe(false);
      // Escape is meant for the question, however soon.
      await userEvent.type(cancel, '{Escape}', { skipClick: true });
      await expect.element(question(screen)).not.toBeVisible();
    });
  });

  it('T24: keeps the member’s own hide on a newer version where the room is another', async () => {
    const mine = yardWith(hidden, 'hidden');
    const theirs = yardWith({ ...hidden, name: 'Store 7' }, 'hidden');
    /** With one more hidden room round the place. */
    const { features } = theirs['areas'] as { features: { properties: object }[] };
    const safe = structuredClone(features[0]!);
    Object.assign(safe.properties, { ref: 'safe', name: 'Safe' });
    features.push(safe);
    serve([[DRAFT, mine]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await inspect(screen);
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await answer(screen, 'confirm');
    await change(screen, { name: 'My typed name', who: 'Hidden' });
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, theirs],
      [DRAFT, mine],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.poll(textOf(question(screen))).toContain('the room “Safe” (Ground)');
    expect(textOf(question(screen))()).not.toContain('Store 7');
    await answer(screen, 'cancel');
    // “Your other changes stay.”
    await expect.poll(changes(screen)).toContain('Room name: Store 7 → My typed name');
    expect(changes(screen)()).not.toContain('Collection');
    // The hide is there too: shown once more, the place brings back the other room alone.
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await expect.element(question(screen)).toBeVisible();
    expect(textOf(question(screen))()).not.toContain('Store 7');
    await answer(screen, 'confirm');
    await expect.poll(changes(screen)).toContain('Who sees this room: Hidden');
  });

  it('T24: asks nothing of a room the member hid, and keeps the hide without its place', async () => {
    const mine = yardWith(hidden, 'hidden');
    serve([[DRAFT, mine]]);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    const screen = await open();
    await inspect(screen);
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await answer(screen, 'other');
    await change(screen, { who: 'Hidden' });
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    serve([
      [THEIRS, yardWith({ ...hidden, name: 'Store 7' }, 'hidden')],
      [DRAFT, mine],
    ]);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.element(screen.getByTestId('places-refusals')).toBeVisible();
    await expect.element(question(screen)).not.toBeVisible();
    const undoHide = screen.getByRole('button', { name: /^Undo who sees this room/ });
    // Without the hide the room would be shown, so that asks.
    await undoHide.click();
    await expect.poll(textOf(question(screen))).toContain('Store 7');
    await answer(screen, 'cancel');
    await screen.getByRole('button', { name: /^Keep my change: who sees this room/ }).click();
    await expect.element(screen.getByTestId('places-refusals')).not.toBeInTheDocument();
    await expect.element(question(screen)).not.toBeVisible();
    await save(screen);
    expect(saved()).toMatchObject({ audience: 'hidden' });
  });

  it('T24: keeps a hide applied again on a version that hides the room itself', async () => {
    serve([
      [DRAFT, yardWith(shown)],
      [PUBLISHED, yardWith(hidden)],
    ]);
    const screen = await open();
    await inspect(screen);
    await change(screen, { who: 'Hidden' });
    const from = screen.getByTestId('places-start-from');
    await from.selectOptions(PUBLISHED.id);
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.element(from).toBeEnabled();
    await screen
      .getByRole('region', { name: 'Rooms and areas' })
      .getByRole('list')
      .getByRole('button')
      .click();
    await change(screen, {});
    await from.selectOptions(DRAFT.id);
    await expect.poll(changes(screen)).toContain('Who sees this room: Visitors → Hidden');
  });

  it('T24: asks for the name of the place after a yes to none, undone or typed again', async () => {
    serve([[DRAFT, yardWith({ ...hidden, name: 'Collection' }, 'hidden')]]);
    const screen = await open();
    await inspect(screen);
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await answer(screen, 'other');
    await expect.poll(changes(screen)).toContain('→ none');
    await screen.getByRole('button', { name: /^Undo room name/ }).click();
    await expect.poll(textOf(question(screen))).toContain('the room “Collection”');
    await answer(screen, 'cancel');
    await change(screen, { name: 'Collection' });
    await expect.poll(textOf(question(screen))).toContain('the room “Collection”');
    await answer(screen, 'cancel');
    await save(screen);
    expect(saved()).toMatchObject({ name: null, audience: 'public' });
  });

  it('offers no cleared name for a room that cannot be changed', async () => {
    const map = yardWith(hidden, 'hidden');
    const { features } = map['areas'] as {
      features: { geometry: { coordinates: number[][][] } }[];
    };
    const [ring] = features[0]!.geometry.coordinates;
    const xs = ring!.map(([x]) => x!);
    const west = Math.min(...xs);
    const wide = Math.max(...xs) - west;
    const [, south] = ring!.reduce((a, b) => (b[1]! < a[1]! ? b : a));
    // A hole in the corner, away from the place.
    const [w, e, s, n] = [west + wide * 0.02, west + wide * 0.05, south! + 1e-6, south! + 3e-6];
    features[0]!.geometry.coordinates.push([
      [w, s],
      [w, n],
      [e, n],
      [e, s],
      [w, s],
    ]);
    serve([[DRAFT, map]]);
    const screen = await open();
    await choose(screen, /Collection/);
    await screen
      .getByTestId('place-fields')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await expect.poll(textOf(question(screen))).toContain('Key cupboard');
    expect(screen.getByTestId('places-room-returns-other').query()).toBeNull();
  });

  it.each(['Apply', 'a yes'])('T24: takes not %s while the map is locked', async (what) => {
    serve([[DRAFT, yardWith(hidden)]]);
    const screen = await open();
    await inspect(screen);
    await choose(screen, /Collection/);
    await screen.getByTestId('place-code').fill('K1');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('area-change').click();
    await who(screen, 'Visitors').click({ force: true });
    if (what === 'a yes') {
      await screen.getByTestId('places-room-apply').click();
      await expect.element(question(screen)).toBeVisible();
    }
    // A person cannot press Save behind a window. Its answer is lost, so the map is read again.
    api.importWayfindingVersion.mockRejectedValueOnce(refused('network_error'));
    api.listWayfindingVersions.mockReturnValue(new Promise(() => undefined));
    (screen.getByTestId('places-save').element() as HTMLElement).click();
    await expect
      .element(screen.getByTestId('places-save-state'))
      .toHaveTextContent('Checking whether the save went through…');
    if (what === 'a yes') await answer(screen, 'confirm');
    else await screen.getByTestId('places-room-apply').click();
    await expect.element(dialog(screen)).not.toBeVisible();
    await expect.element(question(screen)).not.toBeVisible();
    expect(changes(screen)()).toContain('K1');
    expect(changes(screen)()).not.toContain('Who sees this room');
    // Nor does the window open.
    const button = screen.getByTestId('area-change');
    await expect.element(button).toHaveAttribute('aria-disabled', 'true');
    await button.click({ force: true });
    await expect.element(dialog(screen)).not.toBeVisible();
  });

  it('closes the window for a room before its change is applied', async () => {
    const calls: string[] = [];
    const screen = await render(
      <RoomDialog
        open
        title="Change room Finch"
        room={{ name: 'Finch', audience: 'hidden' }}
        onApply={() => calls.push('apply')}
        onClose={() => calls.push('close')}
      />,
    );
    await screen.getByTestId('places-room-apply').click();
    expect(calls).toEqual(['close', 'apply']);
  });

  it('only shows a parking area, and says where it is changed; a Viewer gets no button', async () => {
    serve([[DRAFT, yardWith({ ...shown, kind: 'parking' })]]);
    const screen = await open();
    await inspect(screen);
    await expect
      .element(screen.getByTestId('area-fixed'))
      .toMatchTextContent(/^Only rooms, shops.*change it in the map file/);
    expect(screen.getByTestId('area-change').query()).toBeNull();
    await screen.unmount();
    serve([[DRAFT, yardWith(shown)]]);
    const viewer = await open();
    await expect.element(viewer.getByTestId('places-picture')).toBeVisible();
    await viewer.asViewer();
    await inspect(viewer);
    await expect.element(viewer.getByTestId('area-details')).toBeVisible();
    expect(viewer.getByTestId('area-change').query()).toBeNull();
    expect(viewer.getByTestId('area-fixed').query()).toBeNull();
  });

  it('is done with the keyboard alone on a narrow phone, and nothing is cut off', async () => {
    const name = 'K'.repeat(100);
    serve([[DRAFT, yardWith({ ...hidden, name }, 'hidden')]]);
    const screen = await open();
    const { innerWidth, innerHeight } = window;
    const key = (target: Locator, keys: string) =>
      userEvent.type(target, keys, { skipClick: true });
    const tabTo = async (target: Locator) => {
      await expect.element(target).toBeVisible();
      for (let n = 0; n < 40 && document.activeElement !== target.element(); n++) {
        await userEvent.tab();
      }
      await expect.element(target).toHaveFocus();
    };
    const whole = (part: Locator) => {
      // A text field scrolls what is typed.
      for (const one of part.element().querySelectorAll(':not(input)')) {
        expect(one.scrollWidth, one.className).toBeLessThanOrEqual(one.clientWidth || 320);
      }
    };
    try {
      await browserPage.viewport(320, innerHeight);
      const toggle = screen.getByRole('button', { name: 'Inspect rooms' });
      await tabTo(toggle);
      await key(toggle, '{Enter}');
      const row = screen
        .getByRole('region', { name: 'Rooms and areas' })
        .getByRole('list')
        .getByRole('button');
      await tabTo(row);
      await key(row, '{Enter}');
      const button = screen.getByTestId('area-change');
      await tabTo(button);
      await key(button, '{Enter}');
      await expect.element(dialog(screen)).toBeVisible();
      await expect.element(dialog(screen)).toHaveAccessibleName(`Change room ${name}`);
      whole(dialog(screen));
      const field = screen.getByTestId('places-room-name');
      await tabTo(field);
      await userEvent.tab();
      await expect.element(who(screen, 'Hidden')).toHaveFocus();
      await key(who(screen, 'Hidden'), '{ArrowLeft}');
      await expect.element(who(screen, 'Visitors')).toBeChecked();
      await tabTo(field);
      // Enter in the field applies.
      await key(field, '{Enter}');
      await expect.element(question(screen)).toBeVisible();
      await expect.element(question(screen)).toHaveAccessibleDescription(new RegExp(`“${name}”`));
      whole(question(screen));
      const yes = screen.getByTestId('places-room-returns-confirm');
      await tabTo(yes);
      await held();
      await key(yes, '{Enter}');
      await expect.poll(changes(screen)).toContain('Hidden → Visitors');
      await expect.element(button).toHaveFocus();
      // The question with three answers, too.
      await choose(screen, /Collection/);
      await screen.getByRole('button', { name: /^Undo who sees this room/ }).click();
      await screen
        .getByTestId('place-fields')
        .getByRole('radio', { name: 'Visitors' })
        .click({ force: true });
      await expect.element(screen.getByTestId('places-room-returns-other')).toBeVisible();
      whole(question(screen));
    } finally {
      await browserPage.viewport(innerWidth, innerHeight);
    }
  });
});

describe('drawing a room', () => {
  usePortalDocument();
  const { innerWidth, innerHeight } = window;
  afterEach(() => browserPage.viewport(innerWidth, innerHeight));

  const M = { lon: 96_300, lat: 111_195 };
  const saved7 = (value: number) => Number(value.toFixed(7));
  const at = (east: number, north: number): [number, number] => [
    saved7(135 + east / M.lon),
    saved7(-30 + north / M.lat),
  ];
  const ring = ([west, south, east, north]: readonly [number, number, number, number]) => [
    at(west, south),
    at(east, south),
    at(east, north),
    at(west, north),
    at(west, south),
  ];
  interface Drawn {
    levels: { features: { geometry: { coordinates: number[][][] } }[] };
    areas: {
      features: {
        type: 'Feature';
        geometry: { type: 'Polygon'; coordinates: number[][][] };
        properties: Record<string, unknown>;
      }[];
    };
    places: Yard['places'];
    paths: {
      features: { geometry: { coordinates: number[][] }; properties: Record<string, unknown> }[];
    };
  }
  /** The invented floor of the design: 36 m by 20 m, with an entrance and two places. */
  const floor = (
    rooms: readonly {
      readonly ref: string;
      readonly kind?: string;
      readonly name: string | null;
      readonly box: readonly [number, number, number, number];
      readonly audience?: string;
      readonly hole?: readonly [number, number, number, number];
    }[] = [],
  ) => {
    const map = inventedMap() as unknown as Drawn;
    map.levels.features[0]!.geometry.coordinates = [ring([-18, -10, 18, 10])];
    const [gate, kiosk, plant] = map.places.features;
    gate!.geometry.coordinates = at(-16, -3);
    kiosk!.geometry.coordinates = at(0, 3);
    plant!.geometry.coordinates = at(8, 3);
    const [one, two] = map.paths.features;
    one!.geometry.coordinates = [at(-16, -3), at(0, -3)];
    two!.geometry.coordinates = [at(0, -3), at(0, 3)];
    two!.properties['audience'] = 'public';
    map.areas.features = rooms.map(
      ({ ref, kind = 'shop', name, box, audience = 'public', hole }) => ({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [ring(box), ...(hole === undefined ? [] : [ring(hole).toReversed()])],
        },
        properties: { ref, level: 'ground', kind, name, audience },
      }),
    );
    return map;
  };

  const panel = (screen: Screen) => screen.getByTestId('area-drawing');
  const begin = (screen: Screen) => screen.getByTestId('areas-add').click();
  const field = (screen: Screen, which: 0 | 1, way: 'east' | 'north') =>
    screen.getByTestId(`area-${way}-${String(which)}`);
  const type = async (screen: Screen, box: readonly [number, number, number, number]) => {
    const [west, south, east, north] = box;
    await field(screen, 0, 'east').fill(String(west));
    await field(screen, 0, 'north').fill(String(south));
    await field(screen, 1, 'east').fill(String(east));
    await field(screen, 1, 'north').fill(String(north));
  };
  const found = (screen: Screen) => textOf(screen.getByTestId('area-found'));
  const size = (screen: Screen) => textOf(screen.getByTestId('area-size'));
  const apply = async (screen: Screen) => {
    await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('area-apply').click();
  };
  /** Where a point of the map, in metres from its centre, is on the screen. */
  const onScreen = (screen: Screen, east: number, north: number): [number, number] => {
    const svg = screen.getByTestId('places-picture').element() as SVGSVGElement;
    const { x, y } = new DOMPoint(east, -north).matrixTransform(svg.getScreenCTM()!);
    return [x, y];
  };
  const clickAt = async (screen: Screen, east: number, north: number) => {
    const picture = screen.getByTestId('places-picture');
    const box = picture.element().getBoundingClientRect();
    const [x, y] = onScreen(screen, east, north);
    await picture.click({ position: { x: x - box.left, y: y - box.top } });
  };
  const outlineOfTrial = (screen: Screen) =>
    screen.container.querySelector('.tx-places-picture__trial')?.getAttribute('d') ?? null;
  const areas = () => {
    const [, checked] = api.importWayfindingVersion.mock.lastCall as [string, { map: Drawn }];
    return checked.map.areas.features;
  };
  const save = async (screen: Screen) => {
    api.importWayfindingVersion.mockResolvedValue(wayfindingVersion(5));
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByText(/^Landed on/)).toBeVisible();
  };
  const inspect = async (screen: Screen, name: RegExp) => {
    await screen.getByRole('button', { name: 'Inspect rooms' }).click();
    await screen
      .getByRole('region', { name: 'Rooms and areas' })
      .getByRole('list')
      .getByRole('button', { name })
      .click();
  };
  /** Pointer events as the browser would send them, for the ends of a drag it decides itself. */
  const pointer = (screen: Screen, type: string, [clientX, clientY]: readonly number[], id = 1) => {
    const picture = screen.getByTestId('places-picture').element() as SVGSVGElement;
    vi.spyOn(picture, 'setPointerCapture').mockImplementation(() => undefined);
    picture.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: id,
        isPrimary: id === 1,
        pointerType: 'mouse',
        button: 0,
        clientX: clientX!,
        clientY: clientY!,
      }),
    );
  };

  const EXAMPLE = [
    ['corridor', [-17, -7, 17, 1]],
    ['shop', [-12, 1, -4, 8]],
    ['shop', [-4, 1, 4, 8]],
    ['shop', [4, 1, 12, 8]],
  ] as const;

  it('draws the four example areas with the keyboard alone, hidden and with no name', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await expect.element(screen.getByTestId('places-picture')).toBeVisible();
    const press = async (id: string, key: string) => {
      const element = screen.getByTestId(id).element() as HTMLElement;
      element.focus();
      await userEvent.type(element, key, { skipClick: true });
    };
    for (const [kind, box] of EXAMPLE) {
      await press('areas-add', '{Enter}');
      await expect.poll(focused).toBe('area-drawing');
      await screen.getByTestId('area-kind').selectOptions(kind);
      await type(screen, box);
      await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
      expect(size(screen)()).toContain(
        `${(box[2] - box[0]).toFixed(1)} m wide, ${(box[3] - box[1]).toFixed(1)} m deep`,
      );
      await press('area-apply', '{Enter}');
      await expect.element(panel(screen)).not.toBeInTheDocument();
      // A second press of Enter opens no other one, and what was said of the first stays.
      await expect.poll(focused).toBe('places-move-refused');
      await userEvent.type(window.document.activeElement!, '{Enter}', { skipClick: true });
      expect(panel(screen).query()).toBeNull();
    }
    expect(textOf(screen.getByTestId('places-move-refused'))()).toContain(
      'The room is hidden and has no name.',
    );
    for (const mock of Object.values(api)) mock.mockClear();
    await save(screen);
    expect(areas().map(({ properties, geometry }) => [properties, geometry.coordinates])).toEqual(
      EXAMPLE.map(([kind, box]) => [
        {
          ref: expect.stringMatching(/^area-[0-9a-f-]{36}$/) as string,
          level: 'ground',
          kind,
          name: null,
          audience: 'hidden',
        },
        [ring(box)],
      ]),
    );
    expect(new Set(areas().map(({ properties }) => properties['ref'])).size).toBe(4);
    expect(Object.values(api).reduce((sum, mock) => sum + mock.mock.calls.length, 0)).toBe(1);
  });

  it('moves a corner by 0.1 m with an arrow key and by 0.5 m with a button, and goes back', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [-4, 1, 4, 8]);
    (field(screen, 1, 'east').element() as HTMLElement).focus();
    await userEvent.type(field(screen, 1, 'east').element(), '{ArrowUp}', { skipClick: true });
    await expect.element(field(screen, 1, 'east')).toHaveValue('4.1');
    await screen.getByRole('button', { name: 'Decrease metres north, opposite corner' }).click();
    await expect.element(field(screen, 1, 'north')).toHaveValue('7.5');
    expect(size(screen)()).toContain('8.1 m wide, 6.5 m deep');
    // What cannot be read is said, stays, and is no outline to apply.
    await field(screen, 1, 'north').fill('7,5');
    await expect.element(panel(screen).getByText(/Type a number of metres/)).toBeVisible();
    await field(screen, 0, 'east').click();
    await expect.element(field(screen, 1, 'north')).toHaveValue('7,5');
    // Longer than the outline takes to be judged.
    await expect.poll(found(screen)).not.toContain('Working out');
    await new Promise((done) => setTimeout(done, 100));
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('area-back').click();
    await expect.element(field(screen, 1, 'north')).toHaveValue('8');
    await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
    // An empty field is a corner that is not there.
    await field(screen, 1, 'north').fill('');
    await expect.poll(() => outlineOfTrial(screen)).toBeNull();
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
  });

  it('puts a corner by a click, moves it by a drag as far as the pointer goes, and takes no click after it', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await begin(screen);
    await clickAt(screen, -3.7, 1.2);
    // A click is on a whole pixel, so near it: then exactly.
    await expect.poll(size(screen)).toBe('');
    await expect
      .poll(() => field(screen, 0, 'east').element())
      .toHaveProperty('value', expect.stringMatching(/^-3\.[678]$/));
    await expect.element(panel(screen).getByText('Now the opposite corner.')).toBeVisible();
    // A place under the click is no place to choose now.
    await clickAt(screen, 4, 8);
    await expect.poll(size(screen)).toMatch(/7\.[678] m wide, 6\.[789] m deep/);
    await expect.element(screen.getByTestId('places-none-chosen')).toBeVisible();
    await type(screen, [-3.7, 1.2, 4, 8]);

    // From beside the corner: it moves by 2 m and 1 m, not to the pointer.
    const [x, y] = onScreen(screen, 4, 8);
    const [toX, toY] = onScreen(screen, 6, 7);
    const by = [toX - x, toY - y] as const;
    pointer(screen, 'pointerdown', [x + 12, y + 9]);
    pointer(screen, 'pointermove', [x + 12 + by[0], y + 9 + by[1]]);
    await expect.poll(size(screen)).toBe('East 6.0 m, North 7.0 m. 9.7 m wide, 5.8 m deep');
    // The outline is judged when it is let go, not on the way.
    pointer(screen, 'pointerup', [x + 12 + by[0], y + 9 + by[1]]);
    (screen.getByTestId('places-picture').element() as SVGSVGElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: x + 60, clientY: y + 60 }),
    );
    await expect.element(field(screen, 1, 'east')).toHaveValue('6');
    await expect.element(field(screen, 1, 'north')).toHaveValue('7');

    // The other corner, onto Finch's exactly.
    const from = onScreen(screen, -3.7, 1.2);
    const both = outlineOfTrial(screen);
    pointer(screen, 'pointerdown', [from[0] + 6, from[1] + 6]);
    pointer(screen, 'pointerup', [from[0] + 6, from[1] + 6]);
    (screen.getByTestId('places-picture').element() as SVGSVGElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: from[0] + 6, clientY: from[1] + 6 }),
    );
    await expect.poll(size(screen)).toContain('East -3.7 m, North 1.2 m');
    // Taken hold of, and no corner put where the press was.
    expect(outlineOfTrial(screen)).toBe(both);
    await screen.getByTestId('area-nearby').click();
    await expect.element(field(screen, 0, 'east')).toHaveValue('-4');
    await expect.poll(focused).toBe('area-drawing');
    await expect.element(screen.getByTestId('area-nearby')).not.toBeInTheDocument();
    await apply(screen);
    await save(screen);
    const [finch, mine] = areas().map(({ geometry }) => geometry.coordinates[0]!);
    expect(mine![0]).toEqual(finch![1]);
  });

  it('puts the second corner close to the first, of a small room on a large level', async () => {
    const map = floor();
    map.levels.features[0]!.geometry.coordinates = [ring([-300, -200, 300, 200])];
    serve([[DRAFT, map]]);
    const screen = await open();
    await begin(screen);
    const [x, y] = onScreen(screen, 40, 30);
    for (const by of [0, 7]) {
      pointer(screen, 'pointerdown', [x + by, y + by]);
      pointer(screen, 'pointerup', [x + by, y + by]);
      (screen.getByTestId('places-picture').element() as SVGSVGElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: x + by, clientY: y + by }),
      );
      await expect
        .poll(() => screen.getByTestId('area-handle').all().length)
        .toBe(by === 0 ? 1 : 2);
    }
    expect(outlineOfTrial(screen)).not.toBeNull();
  });

  it('changes nothing by a drag that is cancelled, and Escape ends the drag before the tool', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [-4, 1, 4, 8]);
    const before = outlineOfTrial(screen);
    const [x, y] = onScreen(screen, 4, 8);
    const ends: Record<string, () => void> = {
      cancelled: () => {
        pointer(screen, 'pointercancel', [x + 40, y]);
      },
      'capture lost': () => {
        pointer(screen, 'lostpointercapture', [x + 40, y]);
      },
      'second finger': () => {
        pointer(screen, 'pointerdown', [x - 90, y], 2);
      },
      Escape: () => {
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      },
    };
    for (const [end, how] of Object.entries(ends)) {
      pointer(screen, 'pointerdown', [x, y]);
      pointer(screen, 'pointermove', [x + 40, y]);
      await expect.poll(() => outlineOfTrial(screen), { message: end }).not.toBe(before);
      how();
      await expect.poll(() => outlineOfTrial(screen), { message: end }).toBe(before);
      // What the pointer still does belongs to nothing.
      pointer(screen, 'pointermove', [x + 60, y]);
      pointer(screen, 'pointerup', [x + 60, y]);
      (screen.getByTestId('places-picture').element() as SVGSVGElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: x + 60, clientY: y }),
      );
      await new Promise((done) => setTimeout(done, 30));
      expect(outlineOfTrial(screen), end).toBe(before);
      await expect.element(field(screen, 1, 'east')).toHaveValue('4');
    }
    // Also a press that has not moved yet.
    pointer(screen, 'pointerdown', [x, y]);
    ends['second finger']!();
    pointer(screen, 'pointerup', [x, y]);
    (screen.getByTestId('places-picture').element() as SVGSVGElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: x + 60, clientY: y }),
    );
    await new Promise((done) => setTimeout(done, 30));
    expect(outlineOfTrial(screen)).toBe(before);
    ends['Escape']!();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect.poll(focused).toBe('areas-add');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('is drawn with a finger: a tap marks, a button puts, and a second tap on it does nothing', async () => {
    await browserPage.viewport(390, 844);
    await withTouch(async () => {
      serve([[DRAFT, floor()]]);
      const screen = await open();
      await begin(screen);
      const middle = (id: string): [number, number] => {
        const box = screen.getByTestId(id).element().getBoundingClientRect();
        return [box.left + box.width / 2, box.top + box.height / 2];
      };
      const put = async () => {
        screen.getByTestId('area-put').element().scrollIntoView({ block: 'center' });
        const spot = middle('area-put');
        // Twice, as a hand that is unsure does.
        await touch(spot);
        await touch(spot);
      };
      const picture = screen.getByTestId('places-picture');
      const tap = async (east: number, north: number) => {
        picture.element().scrollIntoView({ block: 'center' });
        await touch(onScreen(screen, east, north));
        await expect.element(screen.getByTestId('area-spot')).toBeVisible();
      };
      await tap(-4, 1);
      expect(outlineOfTrial(screen)).toBeNull();
      expect(screen.getByTestId('area-handle').query()).toBeNull();
      await put();
      await expect.element(screen.getByTestId('area-spot')).not.toBeInTheDocument();
      await expect.poll(() => screen.getByTestId('area-handle').all().length).toBe(1);
      await expect.element(screen.getByTestId('area-put')).toHaveAttribute('aria-disabled', 'true');
      await tap(4, 8);
      await put();
      await expect.poll(() => outlineOfTrial(screen)).not.toBeNull();
      // Still drawing: neither tap reached "Apply".
      await expect.element(panel(screen)).toBeVisible();
      const [wide, deep] = (/([\d.]+) m wide, ([\d.]+) m deep/.exec(size(screen)()) ?? [])
        .slice(1)
        .map(Number);
      expect(Math.abs(wide! - 8)).toBeLessThan(0.4);
      expect(Math.abs(deep! - 7)).toBeLessThan(0.4);

      // The finger lies beside the corner, and the corner goes as far as the finger.
      picture.element().scrollIntoView({ block: 'center' });
      const handle = screen.container.querySelector('[data-testid="area-handle"][data-active]')!;
      const corner = () =>
        handle.querySelector('.tx-places-picture__handle')!.getBoundingClientRect();
      const [left, top] = [corner().left, corner().top];
      const start = [left + corner().width / 2 + 18, top + corner().height / 2 + 18] as const;
      const scrolled = window.scrollY;
      await touch(start, [start[0] + 20, start[1] + 6], [start[0] + 40, start[1] + 12]);
      await expect.poll(() => Math.abs(corner().left - left - 40)).toBeLessThan(2);
      expect(Math.abs(corner().top - top - 12)).toBeLessThan(2);
      expect(window.scrollY).toBe(scrolled);
      expect(screen.getByTestId('area-spot').query()).toBeNull();

      // The other corner is only taken hold of, by a tap: a finger that moves there scrolls.
      const drawn = outlineOfTrial(screen);
      const other = screen.container
        .querySelector('[data-testid="area-handle"]:not([data-active]) .tx-places-picture__handle')!
        .getBoundingClientRect();
      const [ox, oy] = [other.left + other.width / 2, other.top + other.height / 2];
      await touch([ox, oy], [ox + 20, oy - 20], [ox + 40, oy - 40]);
      await new Promise((done) => setTimeout(done, 100));
      expect(outlineOfTrial(screen)).toBe(drawn);

      // Everything to press is as large as a finger, and the picture beside a corner scrolls.
      const pressed = [...panel(screen).element().querySelectorAll('button, select')];
      expect(pressed.length).toBeGreaterThan(12);
      for (const one of pressed) {
        const { width, height } = one.getBoundingClientRect();
        expect(
          Math.min(width, height),
          one.getAttribute('aria-label') ?? one.textContent,
        ).toBeGreaterThanOrEqual(44);
      }
      for (const one of screen.container.querySelectorAll('.tx-places-picture__corner')) {
        const hit = one.querySelector('.tx-places-picture__hit')!.getBoundingClientRect();
        expect(Math.min(hit.width, hit.height)).toBeGreaterThanOrEqual(43.9);
      }
      expect(getComputedStyle(picture.element()).touchAction).toBe('auto');
      expect(getComputedStyle(handle).touchAction).toBe('none');
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
      await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
      await expectAccessible('page wayfinding places, drawing a room on a phone');
    });
  });

  it.each([
    ['cuts across a shop', [-6, 2, 2, 6], /cut across each other on Ground/],
    ['has no width', [2, 2, 2, 6], /at least 0\.1 m/],
    ['leaves the level', [10, 2, 20, 6], /would leave Ground: its .*east.* wall/],
    ['has a cut-out of the level inside it', [5, -9, 16, -4], /cut out of/],
  ] as const)('T24: takes no room that %s, and says so', async (_, box, why) => {
    const map = floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }]);
    map.levels.features[0]!.geometry.coordinates.push(ring([8, -8, 12, -6]).toReversed());
    serve([[DRAFT, map]]);
    const screen = await open();
    await begin(screen);
    await type(screen, box);
    await expect.poll(found(screen)).toMatch(why);
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('area-apply').click({ force: true });
    await expect.element(panel(screen)).toBeVisible();
    // It traps nobody.
    await screen.getByTestId('area-cancel').click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
  });

  it('T24: says before Apply what a tap opens and where the names stand, of a cafe inside a store', async () => {
    const map = floor([{ ref: 'store', name: 'Store', box: [-10, 0, 10, 9] }]);
    serve([[DRAFT, map]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [-2, 1, 2, 5]);
    await expect.element(screen.getByTestId('area-notes')).toBeVisible();
    const said = found(screen)();
    expect(said).toContain('It stands inside the shop “Store”.');
    expect(said).toContain('Places that would then stand in it: “Visitor kiosk”.');
    expect(said).toContain('hiding one of these places would hide the room with it');
    expect(said).toMatch(/Once visitors see it, a tap in it on a phone/);
    await expect.element(screen.getByTestId('area-left')).toMatchTextContent(/19,99\d more places/);
    await expect
      .element(panel(screen).getByText(/Showing a place in it does not show/))
      .toBeVisible();
  });

  it('draws a room again by one corner, keeps the old outline until Apply, and undoes it', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    const old = () =>
      screen.getByTestId('area-outline').element().querySelector('path')!.getAttribute('d');
    const first = old();
    await screen.getByTestId('area-draw').click();
    await expect.poll(focused).toBe('area-drawing');
    await expect.element(screen.getByTestId('area-corner')).toHaveValue('North-east');
    await screen.getByTestId('area-corner').selectOptions('South-west');
    await expect.element(field(screen, 1, 'east')).toHaveValue('-12');
    expect(panel(screen).element().textContent).toContain('stays at East -4.0 m, North 8.0 m');
    await field(screen, 1, 'east').fill('-14');
    await expect.poll(size(screen)).toContain('10.0 m wide');
    // Save waits for it, and nothing is changed yet.
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    expect(old()).toBe(first);
    await apply(screen);
    await expect.poll(focused).toBe('places-move-refused');
    expect(old()).not.toBe(first);
    const changes = textOf(screen.getByTestId('places-changes'));
    await expect
      .poll(changes)
      .toContain('Outline: 8.0 m wide, 7.0 m deep → 10.0 m wide, 7.0 m deep');
    await expect
      .poll(textOf(screen.getByTestId('places-checks')))
      .toContain(
        'Visitors will see the shop “Finch” (Ground) with another outline once this version is published.',
      );
    await screen.getByRole('button', { name: /^Undo outline of/ }).click();
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect.poll(old).toBe(first);
  });

  it('takes the second click of a double click on a button for no corner', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    await expect.element(panel(screen)).toBeVisible();
    const drawn = outlineOfTrial(screen);
    // The browser counts the clicks at one spot, also when another element is there by the second.
    const second = (detail: number) => {
      const [clientX, clientY] = onScreen(screen, 4, 3);
      const picture = screen.getByTestId('places-picture').element();
      picture.dispatchEvent(new MouseEvent('click', { bubbles: true, detail, clientX, clientY }));
    };
    second(2);
    // Then an ordinary one: only that has moved the corner.
    await expect.element(screen.getByTestId('area-back')).toHaveAttribute('aria-disabled', 'true');
    expect(outlineOfTrial(screen)).toBe(drawn);
    second(1);
    await expect.poll(() => outlineOfTrial(screen)).not.toBe(drawn);
  });

  it('lets a phone type a minus, and says that it asks before a room is lost', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    for (const n of [0, 1] as const) {
      for (const way of ['east', 'north'] as const) {
        await expect.element(field(screen, n, way)).toHaveAttribute('inputmode', 'text');
      }
    }
    expect(panel(screen).element().textContent).toContain(
      'you are asked before you leave this page or open another version with it',
    );
  });

  it('T24: asks by name before a new room is shown, and again when it is drawn otherwise', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [4, 1, 12, 8]);
    await apply(screen);
    await inspect(screen, /Unnamed.*New/);
    await screen.getByTestId('area-change').click();
    await screen.getByTestId('places-room-name').fill('Plum');
    await screen
      .getByTestId('places-room')
      .getByRole('radio', { name: 'Visitors' })
      .click({ force: true });
    await screen.getByTestId('places-room-apply').click();
    const question = screen.getByTestId('places-room-returns');
    const answer = async (which: 'confirm' | 'cancel') => {
      await expect.element(question).toBeVisible();
      await expect.element(question).toMatchTextContent(/Plum/);
      await held();
      await screen.getByTestId(`places-room-returns-${which}`).click();
      await expect.element(question).not.toBeVisible();
    };
    await answer('confirm');
    const changes = textOf(screen.getByTestId('places-changes'));
    await expect.poll(changes).toContain('Who sees this room: Hidden → Visitors');
    // In no version yet, so the list has it as the draft calls it.
    const list = screen.getByRole('region', { name: 'Rooms and areas' }).getByRole('list');
    await expect.element(list.getByRole('button', { name: /Plum.*New/ })).toBeVisible();

    await screen.getByTestId('area-draw').click();
    await field(screen, 1, 'north').fill('7');
    await apply(screen);
    // Without the yes the tool stays as it was, and so does the draft. Escape is the window's.
    await expect.element(question).toBeVisible();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await answer('cancel');
    await expect.element(field(screen, 1, 'north')).toHaveValue('7');
    expect(changes()).toContain('8.0 m wide, 7.0 m deep');
    await apply(screen);
    await answer('confirm');
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect.poll(changes).toContain('8.0 m wide, 6.0 m deep');
    await save(screen);
    expect(areas()).toMatchObject([
      {
        geometry: { coordinates: [ring([4, 1, 12, 7])] },
        properties: { name: 'Plum', audience: 'public' },
      },
    ]);
  });

  it('keeps Save, the level and the other tools waiting while a room is drawn', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await choose(screen, /Visitor kiosk/);
    await screen.getByTestId('place-code').fill('K1');
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-add').click();
    await begin(screen);
    await expect.element(screen.getByTestId('places-adding')).not.toBeInTheDocument();
    for (const id of ['places-save', 'places-add', 'areas-add']) {
      await expect.element(screen.getByTestId(id)).toHaveAttribute('aria-disabled', 'true');
    }
    await expect
      .element(screen.getByRole('button', { name: 'Inspect rooms' }))
      .not.toBeInTheDocument();
    await screen.getByTestId('area-cancel').click();
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await expect.element(screen.getByRole('button', { name: 'Inspect rooms' })).toBeVisible();
  });

  it('forgets half a number once its corner is put otherwise, and keeps the name of a corner', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [4, 1, 12, 7]);
    await field(screen, 1, 'north').fill('7,5');
    await expect.poll(found(screen)).not.toContain('Working out');
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await clickAt(screen, 8, 4);
    await expect.element(field(screen, 1, 'north')).not.toHaveValue('7,5');
    await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('area-cancel').click();

    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    const which = screen.getByTestId('area-corner');
    await which.selectOptions('South-west');
    await field(screen, 1, 'east').fill('');
    await expect.element(which).toHaveValue('South-west');
    await expect
      .element(panel(screen).getByRole('group', { name: 'South-west corner' }))
      .toBeVisible();
    // Another corner is taken from where they were.
    await which.selectOptions('North-west');
    await expect.element(which).toHaveValue('North-west');
    await expect.element(field(screen, 1, 'east')).toHaveValue('-12');
    // In whole centimetres, as a saved position rounds.
    await expect.element(field(screen, 1, 'north')).toHaveValue('7.99');
    // Both eastern corners have the same East: half a number stays with the one it was typed of.
    await which.selectOptions('North-east');
    await field(screen, 1, 'east').fill('-');
    await which.selectOptions('South-east');
    await expect.element(field(screen, 1, 'east')).toHaveValue('-4');
    await field(screen, 1, 'east').fill('abc');
    const [x, y] = onScreen(screen, -4, 8);
    pointer(screen, 'pointerdown', [x, y]);
    pointer(screen, 'pointerup', [x, y]);
    await expect.element(which).toHaveValue('North-east');
    await expect.element(field(screen, 1, 'east')).toHaveValue('-4');
    // What is typed of two corners is two steps back.
    await field(screen, 1, 'east').fill('-5');
    await which.selectOptions('South-west');
    await field(screen, 1, 'east').fill('-11');
    await screen.getByTestId('area-back').click();
    await expect.poll(size(screen)).toContain('7.0 m wide');
    // A step back leaves no half a number, also of the same corner.
    await which.selectOptions('North-east');
    await field(screen, 1, 'east').fill('-6');
    await field(screen, 1, 'north').fill('-');
    await screen.getByTestId('area-back').click();
    await expect.element(field(screen, 1, 'north')).toHaveValue('7.99');
  });

  it('T24: a room drawn round a place that goes waits, and is kept by a choice made for it', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    await screen.getByTestId('area-corner').selectOptions('South-east');
    await field(screen, 1, 'east').fill('3');
    await apply(screen);
    await choose(screen, /Visitor kiosk/);
    await screen.getByRole('radio', { name: 'Hidden' }).click({ force: true });
    await expect
      .poll(textOf(screen.getByTestId('places-refusals')))
      .toContain('leave the room “Finch” (Ground) on it');
    await expect
      .element(screen.getByTestId('places-save'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByRole('button', { name: /^Keep my change/ }).click();
    await save(screen);
    expect(areas()).toMatchObject([
      { geometry: { coordinates: [ring([-12, 1, 3, 8])] }, properties: { audience: 'public' } },
    ]);
  });

  it('stays on the level it was begun on, whatever place is chosen meanwhile', async () => {
    serve([[DRAFT, inventedHall()]]);
    const screen = await open();
    const picture = screen.getByTestId('places-picture');
    const level = screen.getByTestId('places-level');
    await level.selectOptions('G');
    const ground = picture.element().querySelector('.tx-places-picture__level')?.getAttribute('d');
    const label = picture.element().getAttribute('aria-label');
    await begin(screen);
    await expect.element(level).toBeDisabled();
    const above = inventedHall() as unknown as Yard;
    const { name } = above.places.features.find(
      ({ properties }) => properties['level'] === '1',
    )!.properties;
    await choose(screen, new RegExp(String(name)));
    await expect.element(screen.getByTestId('place-name')).toHaveValue(String(name));
    expect(picture.element().getAttribute('aria-label')).toBe(label);
    expect(picture.element().querySelector('.tx-places-picture__level')?.getAttribute('d')).toBe(
      ground,
    );
    await screen.getByTestId('area-cancel').click();
    await expect.element(level).toHaveValue('1');
  });

  it('T24: applies nothing before it was judged, tells no late answer, and says when there is none', async () => {
    const asked: Parameters<ReturnType<typeof outlineChecker>['check']>[0][] = [];
    const stop = vi.fn();
    vi.mocked(outlineChecker).mockReturnValue({
      check: (question) => {
        asked.push(question);
      },
      stop,
    });
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [-4, 1, 4, 8]);
    await expect.poll(() => asked.length).toBe(1);
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await field(screen, 1, 'north').fill('7');
    asked[0]!.tell(['Of the outline before.']);
    await expect.poll(() => asked.length).toBe(2);
    expect(found(screen)()).toBe('Working out what this changes…');
    asked[1]!.tell(null);
    await expect.poll(found(screen)).toContain('Could not work out what this changes');
    // Later still, it takes nothing from what is known of the newer one.
    asked[0]!.tell(['Of the outline before.']);
    await new Promise((done) => setTimeout(done, 50));
    expect(found(screen)()).toContain('Could not work out what this changes');
    await apply(screen);
    await expect.element(panel(screen)).not.toBeInTheDocument();
    expect(stop).toHaveBeenCalled();
  });

  it('T24: waits where a newer version has the new room otherwise, until mine is kept', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [4, 1, 12, 8]);
    await apply(screen);
    api.importWayfindingVersion.mockRejectedValueOnce(refused('stale'));
    await expect.element(screen.getByTestId('places-save')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('places-save').click();
    await expect.element(screen.getByTestId('places-put-on-newest')).toBeVisible();
    const ref = String(areas()[0]?.properties['ref']);
    // It went through once, and somebody drew the room smaller since.
    const theirs = floor([{ ref, name: null, box: [4, 1, 10, 8], audience: 'hidden' }]);
    serve([
      [wayfindingVersion(3), theirs],
      [DRAFT, floor()],
    ]);
    // What is drawn meanwhile is of the version before, and goes with it.
    await begin(screen);
    await screen.getByTestId('places-put-on-newest').click();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect
      .poll(textOf(screen.getByTestId('places-refusals')))
      .toContain('A room you added is in this version already, and is not as you drew it.');
    await screen.getByRole('button', { name: /^Keep my change/ }).click();
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toContain('Outline: 6.0 m wide, 7.0 m deep → 8.0 m wide, 7.0 m deep');
    await save(screen);
    expect(areas()).toMatchObject([
      { geometry: { coordinates: [ring([4, 1, 12, 8])] }, properties: { ref, audience: 'hidden' } },
    ]);
  });

  it('keeps a number that cannot be read while another one is typed, and waits for it', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    // Key by key, as a comma is typed: "-3" is a number before it.
    const east = field(screen, 1, 'east');
    await east.fill('-3');
    await east.fill('-3,');
    await east.fill('-3,5');
    await field(screen, 1, 'north').fill('7');
    await expect.poll(size(screen)).toContain('6.0 m deep');
    await expect.element(east).toHaveValue('-3,5');
    await expect.element(panel(screen)).toMatchTextContent(/Type a number of metres/);
    await expect.poll(found(screen)).not.toContain('Working out');
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await east.fill('-3.5');
    await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
    await screen.getByTestId('area-back').click();
    await screen.getByTestId('area-back').click();
    await screen.getByTestId('area-back').click();
    await screen.getByTestId('area-cancel').click();

    // Of a new rectangle, with the other corner typed after it.
    await begin(screen);
    for (const [n, way, text] of [
      [0, 'east', '2,5'],
      [0, 'north', '1'],
      [1, 'east', '9'],
      [1, 'north', '6'],
    ] as const) {
      if (text === '2,5') await field(screen, n, way).fill('2');
      await field(screen, n, way).fill(text);
    }
    await expect.element(field(screen, 0, 'east')).toHaveValue('2,5');
    await expect
      .element(screen.getByTestId('area-single'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('area-single').click({ force: true });
    await expect.element(field(screen, 0, 'east')).toHaveValue('2,5');
    await screen.getByTestId('area-cancel').click();

    // A click on the first corner waits for it, as "Finish" does.
    await trace(screen);
    await clickAt(screen, 0, 1);
    await clickAt(screen, 4, 1);
    await clickAt(screen, 4, 8);
    await field(screen, 1, 'east').fill('2,5');
    await expect
      .element(screen.getByTestId('area-finish'))
      .toHaveAttribute('aria-disabled', 'true');
    await clickAt(screen, 0, 1);
    await expect.element(field(screen, 1, 'east')).toHaveValue('2,5');
    expect(outlineOfTrial(screen)).not.toMatch(/Z$/);
    await field(screen, 1, 'east').fill('');
    await clickAt(screen, 0, 1);
    await expect.poll(() => outlineOfTrial(screen)).toMatch(/Z$/);
  });

  it('keeps the number fields where they are once a corner is begun', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await trace(screen);
    const top = () => {
      const box = field(screen, 1, 'east').element().getBoundingClientRect();
      return Math.round(box.top - panel(screen).element().getBoundingClientRect().top);
    };
    const before = top();
    await field(screen, 1, 'east').fill('1');
    await expect.element(screen.getByTestId('area-shape-rectangle')).toBeDisabled();
    await expect.element(screen.getByTestId('area-shape-traced')).toBeChecked();
    expect(top()).toBe(before);
    await screen.getByTestId('area-back').click();
    await expect.element(screen.getByTestId('area-shape-rectangle')).not.toBeDisabled();
  });

  it('takes the second click on a wall that is offered for no corner', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await trace(screen);
    await typeCorner(screen, [-3.1, 7.35]);
    await expect.element(screen.getByTestId('area-nearby-wall')).toBeVisible();
    expect(screen.getByTestId('area-nearby').query()).toBeNull();
    await screen.getByTestId('area-nearby-wall').dblClick();
    // The corner is offered now, in the same place.
    await expect.element(screen.getByTestId('area-nearby')).toBeVisible();
    await expect
      .element(panel(screen))
      .toMatchTextContent(/East -4\.0 m, North 7\.3 m|North 7\.4 m/);
  });

  it('ends with the right to change the map, and with an undo of the room it draws again', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [4, 1, 12, 8]);
    await apply(screen);
    await inspect(screen, /Unnamed.*New/);
    // Before those of the version, which can be more than a page.
    const list = screen.getByRole('region', { name: 'Rooms and areas' }).getByRole('list');
    await expect.element(list.getByRole('button').first()).toMatchTextContent(/Unnamed.*New/);
    await screen.getByTestId('area-draw').click();
    await expect.element(panel(screen)).toBeVisible();
    // With a corner moved it asks first.
    await field(screen, 1, 'east').fill('11');
    const undo = screen.getByRole('button', { name: /^Undo adding/ });
    await undo.click();
    await expect
      .element(screen.getByTestId('area-losing'))
      .toMatchTextContent(/lost if you undo adding the room/);
    await held();
    await screen.getByTestId('area-losing-cancel').click();
    await expect.element(field(screen, 1, 'east')).toHaveValue('11');
    await undo.click();
    await held();
    await screen.getByTestId('area-losing-confirm').click();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    // Where any undo puts it: its button has gone.
    await expect.poll(focused).toBe('places-draft');
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await begin(screen);
    await screen.asViewer();
    await expect.element(panel(screen)).not.toBeInTheDocument();
  });

  it('only shows an outline with a hole, and says why', async () => {
    const map = floor([
      { ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8], hole: [-10, 3, -8, 5] },
      { ref: 'kite', name: 'Kite', box: [-4, 1, 4, 8] },
    ]);
    // One that is no rectangle is drawn again like any other.
    map.areas.features[1]!.geometry.coordinates[0]![2] = at(3, 8);
    serve([[DRAFT, map]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await expect.element(screen.getByTestId('area-fixed')).toBeVisible();
    expect(screen.getByTestId('area-draw').query()).toBeNull();
    const list = screen.getByRole('region', { name: 'Rooms and areas' }).getByRole('list');
    await list.getByRole('button', { name: /Kite/ }).click();
    await expect.element(screen.getByTestId('area-fixed')).not.toBeInTheDocument();
    await expect.element(screen.getByTestId('area-draw')).toBeVisible();
    await screen.asViewer();
    await expect.element(screen.getByTestId('area-draw')).not.toBeInTheDocument();
  });

  // A building that stands at an angle of 30 degrees, with one shop, Kite, in it. The new shop is
  // beside it, wall on wall.
  const KITE = [
    [-8, -2],
    [-3.67, 0.5],
    [-5.67, 3.96],
    [-10, 1.46],
  ] as const;
  const BESIDE = [KITE[1], [-0.21, 2.5], [-2.21, 5.96], KITE[2]] as const;
  const angled = () => {
    const map = floor([{ ref: 'kite', name: 'Kite', box: [0, 0, 1, 1] }]);
    const corners = KITE.map(([east, north]) => at(east, north));
    map.areas.features[0]!.geometry.coordinates = [[...corners, corners[0]!]];
    return map;
  };
  const trace = async (screen: Screen) => {
    await begin(screen);
    await screen.getByTestId('area-shape-traced').click({ force: true });
  };
  const typeCorner = async (screen: Screen, [east, north]: readonly [number, number]) => {
    await field(screen, 1, 'east').fill(String(east));
    await field(screen, 1, 'north').fill(String(north));
  };
  /** Types the corners one by one and finishes. */
  const typeAll = async (screen: Screen, corners: readonly (readonly [number, number])[]) => {
    for (const corner of corners) {
      await typeCorner(screen, corner);
      await screen.getByTestId('area-add-corner').click();
    }
    await screen.getByTestId('area-finish').click();
  };
  const savedBeside = async (screen: Screen, exact: readonly number[]) => {
    await apply(screen);
    await save(screen);
    const [kite, mine] = areas().map(({ geometry }) => geometry.coordinates[0]!);
    expect(mine).toHaveLength(5);
    for (const [n, [east, north]] of BESIDE.entries()) {
      expect(Math.abs((mine![n]![0]! - 135) * M.lon - east)).toBeLessThan(0.3);
      expect(Math.abs((mine![n]![1]! + 30) * M.lat - north)).toBeLessThan(0.3);
    }
    for (const n of exact) expect(kite).toContainEqual(mine![n]);
  };

  it('traces a shop in a building at an angle with the mouse, on the corners of the one beside it', async () => {
    serve([[DRAFT, angled()]]);
    const screen = await open();
    await trace(screen);
    await expect
      .element(screen.getByTestId('area-finish'))
      .toHaveAttribute('aria-disabled', 'true');
    for (const [n, [east, north]] of BESIDE.entries()) {
      await clickAt(screen, east + 0.2, north + 0.1);
      await expect.element(panel(screen)).toMatchTextContent(new RegExp(`Corner ${String(n + 2)}`));
      if (n === 1 || n === 2) continue;
      await expect
        .element(screen.getByTestId('area-nearby'))
        .toMatchTextContent(/Use the corner of “Kite”, 0\.\d\d m away/);
      await screen.getByTestId('area-nearby').click();
      await expect.element(screen.getByTestId('area-nearby')).not.toBeInTheDocument();
    }
    // Not closed yet, and no outline to apply.
    expect(outlineOfTrial(screen)).not.toMatch(/Z$/);
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    // The second click of a double click closes nothing; one of its own does.
    const first = (detail: number) => {
      const [clientX, clientY] = onScreen(screen, BESIDE[0][0], BESIDE[0][1]);
      const picture = screen.getByTestId('places-picture').element();
      picture.dispatchEvent(new MouseEvent('click', { bubbles: true, detail, clientX, clientY }));
    };
    first(2);
    await new Promise((done) => setTimeout(done, 50));
    expect(outlineOfTrial(screen)).not.toMatch(/Z$/);
    first(1);
    await expect.poll(() => outlineOfTrial(screen)).toMatch(/Z$/);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4 of 4/);
    await savedBeside(screen, [0, 3]);
  });

  it('goes on by a click after a corner that was typed, which stays', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await trace(screen);
    await typeCorner(screen, [-4, 1]);
    await clickAt(screen, 4, 1);
    await typeCorner(screen, [4, 8]);
    await clickAt(screen, -4, 8);
    await screen.getByTestId('area-finish').click();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4 of 4/);
    await expect.poll(() => outlineOfTrial(screen)).toMatch(/^M-4,-1.*4,-8/);
  });

  it('closes nothing by a click on the first corner while there are only two', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await trace(screen);
    await clickAt(screen, -4, 1);
    await clickAt(screen, 4, 1);
    await clickAt(screen, -4, 1);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4/);
    expect(outlineOfTrial(screen)).not.toMatch(/Z$/);
  });

  it('traces the same with the keyboard alone, and Enter twice opens and applies nothing', async () => {
    serve([[DRAFT, angled()]]);
    const screen = await open();
    const enter = async (id: string) => {
      (screen.getByTestId(id).element() as HTMLElement).focus();
      await userEvent.type(screen.getByTestId(id).element(), '{Enter}', { skipClick: true });
    };
    const again = () =>
      userEvent.type(window.document.activeElement!, '{Enter}', { skipClick: true });
    await enter('areas-add');
    const shape = screen.getByTestId('area-shape-rectangle').element() as HTMLElement;
    shape.focus();
    await userEvent.type(shape, '{ArrowRight}', { skipClick: true });
    await expect.element(screen.getByTestId('area-shape-traced')).toBeChecked();
    for (const [n, corner] of BESIDE.entries()) {
      await typeCorner(screen, corner);
      if (n > 0) expect(size(screen)()).toMatch(/Wall: \d\.\d\d m to corner/);
      await enter('area-add-corner');
      // The same field, for the next corner, and no corner is added by a second press.
      await expect.poll(focused).toBe('area-east-1');
      await again();
      await expect.element(field(screen, 1, 'east')).toHaveValue('');
      await expect.element(panel(screen)).toMatchTextContent(new RegExp(`Corner ${String(n + 2)}`));
    }
    await enter('area-finish');
    await expect.poll(focused).toBe('area-drawing');
    await again();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4 of 4/);
    await savedBeside(screen, [0, 3]);
  });

  it('moves the mark with each tap, also one right after and beside another', async () => {
    await browserPage.viewport(390, 844);
    await withTouch(async () => {
      serve([[DRAFT, floor()]]);
      const screen = await open();
      await begin(screen);
      screen.getByTestId('places-picture').element().scrollIntoView({ block: 'center' });
      const [x, y] = onScreen(screen, 2, 2);
      await touch([x, y]);
      await expect.element(panel(screen)).toMatchTextContent(/You tapped at East 2\.0 m/);
      // The browser takes these two for a double tap.
      await touch([x, y]);
      await touch([x + 12, y]);
      await expect.element(panel(screen)).toMatchTextContent(/You tapped at East (?!2\.0)/);
      await expect.element(panel(screen)).toMatchTextContent(/, North 2\.0 m\. Press/);
    });
  });

  it('traces the same with a finger, where a double tap reaches no other button', async () => {
    await browserPage.viewport(390, 844);
    await withTouch(async () => {
      serve([[DRAFT, angled()]]);
      const screen = await open();
      await trace(screen);
      const press = async (id: string) => {
        const element = screen.getByTestId(id).element();
        element.scrollIntoView({ block: 'center' });
        const box = element.getBoundingClientRect();
        const spot = [box.left + box.width / 2, box.top + box.height / 2] as const;
        await touch(spot);
        await touch(spot);
      };
      const picture = screen.getByTestId('places-picture');
      const tap = async ([east, north]: readonly [number, number]) => {
        picture.element().scrollIntoView({ block: 'center' });
        await touch(onScreen(screen, east, north));
        await expect.element(screen.getByTestId('area-spot')).toBeVisible();
      };
      for (const [n, corner] of BESIDE.entries()) {
        await tap(corner);
        await press('area-put');
        await expect
          .element(panel(screen))
          .toMatchTextContent(new RegExp(`Corner ${String(n + 2)}`));
        if (n === 0 || n === 3) {
          if (screen.getByTestId('area-nearby').query() !== null) await press('area-nearby');
        }
      }
      // A tap on the first corner only marks it.
      await tap(BESIDE[0]);
      expect(outlineOfTrial(screen)).not.toMatch(/Z$/);
      await press('area-finish');
      await expect.poll(() => outlineOfTrial(screen)).toMatch(/Z$/);
      await expect.element(panel(screen)).toMatchTextContent(/Corner 4 of 4/);
      for (const one of panel(screen).element().querySelectorAll('button, select')) {
        const { width, height } = one.getBoundingClientRect();
        expect(Math.min(width, height), one.textContent).toBeGreaterThanOrEqual(44);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
      await expectAccessible('page wayfinding places, drawing a room on a phone');
      for (const [id, count] of [
        ['area-corner-after', 5],
        ['area-corner-remove', 4],
      ] as const) {
        await new Promise((done) => setTimeout(done, 600));
        await press(id);
        await new Promise((done) => setTimeout(done, 100));
        expect(screen.getByTestId('area-corners').getByRole('button').all()).toHaveLength(count);
      }
      await savedBeside(screen, []);
    });
  });

  const L = [
    [-4, 1],
    [6, 1],
    [6, 4],
    [0, 4],
    [0, 8],
    [-4, 8],
  ] as const;

  it('adds a corner to an L and takes one out, goes back, and stops at three', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await trace(screen);
    await typeAll(screen, L);
    const drawn = outlineOfTrial(screen);
    const list = screen.getByTestId('area-corners');
    const take = (n: number) =>
      list.getByRole('button', { name: new RegExp(`^Corner ${String(n)}\\b`) }).click();
    await take(3);
    await expect.element(field(screen, 1, 'east')).toHaveValue('6');
    expect(size(screen)()).toContain('Walls: 3.00 m to corner 2, 6.00 m to corner 4. 6 corners');
    // A screen reader hears which corner it is, and how many there are.
    const told = () => panel(screen).getByRole('status').first();
    await expect.element(told()).toMatchTextContent(/^Corner 3 of 6\. /);
    await screen.getByTestId('area-corner-after').click();
    await expect.element(told()).toMatchTextContent(/^Corner 4 of 7\. /);
    await expect.element(field(screen, 1, 'east')).toHaveValue('3');
    await field(screen, 1, 'north').fill('3');
    await expect.poll(() => outlineOfTrial(screen)).toContain('3,-3');
    await screen.getByTestId('area-corner-remove').click();
    await expect.poll(() => outlineOfTrial(screen)).toBe(drawn);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 3 of 6/);
    await screen.getByTestId('area-back').click();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4 of 7/);
    await screen.getByTestId('area-back').click();
    await screen.getByTestId('area-back').click();
    await expect.poll(() => outlineOfTrial(screen)).toBe(drawn);
    await apply(screen);
    await expect
      .poll(textOf(screen.getByTestId('places-changes')))
      .toContain('New room: 6 corners');
    // It is drawn again by its corners, and nothing of it has changed until one is moved.
    await inspect(screen, /Unnamed.*New/);
    await screen.getByTestId('area-draw').click();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 1 of 6/);
    for (const left of [5, 4, 3]) {
      await screen.getByTestId('area-corner-remove').click();
      await expect
        .element(panel(screen))
        .toMatchTextContent(new RegExp(`of ${String(left)}(?!\\d)`));
    }
    await expect
      .element(screen.getByTestId('area-corner-remove'))
      .toHaveAttribute('aria-disabled', 'true');
    await screen.getByTestId('area-corner-remove').click({ force: true });
    await expect.element(panel(screen)).toMatchTextContent(/of 3(?!\d)/);
  });

  it('T24: takes no bow tie, says which walls meet, and it can be put right', async () => {
    serve([[DRAFT, floor()]]);
    const screen = await open();
    await trace(screen);
    await typeAll(screen, [
      [-4, 1],
      [4, 8],
      [4, 1],
      [-4, 8],
    ]);
    await expect
      .poll(found(screen))
      .toContain('crosses itself: wall 1 (corner 1 to 2) meets wall 3 (corner 3 to 4).');
    await expect.element(screen.getByTestId('area-apply')).toHaveAttribute('aria-disabled', 'true');
    await screen
      .getByTestId('area-corners')
      .getByRole('button', { name: /^Corner 2/ })
      .click();
    await typeCorner(screen, [4, 1]);
    await screen
      .getByTestId('area-corners')
      .getByRole('button', { name: /^Corner 3/ })
      .click();
    await typeCorner(screen, [4, 8]);
    await expect.element(screen.getByTestId('area-apply')).not.toHaveAttribute('aria-disabled');
  });

  it('changes single corners of a rectangle, and one that is a rectangle again changes nothing', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    await screen.getByTestId('area-single').click();
    await expect.poll(focused).toBe('area-drawing');
    await expect.element(panel(screen)).toMatchTextContent(/Corner 3 of 4/);
    await field(screen, 1, 'east').fill('-6');
    await apply(screen);
    const changes = textOf(screen.getByTestId('places-changes'));
    await expect.poll(changes).toContain('Outline: 8.0 m wide, 7.0 m deep → 4 corners');
    await screen.getByTestId('area-draw').click();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 1 of 4/);
    await screen
      .getByTestId('area-corners')
      .getByRole('button', { name: /^Corner 3/ })
      .click();
    await field(screen, 1, 'east').fill('-4');
    await apply(screen);
    await expect.element(screen.getByTestId('places-no-changes')).toBeVisible();
    await expect
      .element(screen.getByTestId('places-move-refused'))
      .toMatchTextContent(/^The outline is as in the version you opened\.$/);
    await screen.getByTestId('area-draw').click();
    await expect.element(screen.getByTestId('area-corner')).toBeVisible();
    await screen.getByTestId('area-single').click();
    // The second click of a double click on that button lands on the list: it takes no corner.
    screen
      .getByTestId('area-corners')
      .getByRole('button')
      .first()
      .element()
      .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    await new Promise((done) => setTimeout(done, 50));
    await expect.element(panel(screen)).toMatchTextContent(/Corner 3 of 4/);
    await screen.getByTestId('area-back').click();
    await expect.element(screen.getByTestId('area-corner')).toHaveValue('North-east');
  });

  it('shows an outline of many corners by small marks, lists 50 at a time, and takes the nearest', async () => {
    const map = floor([{ ref: 'finch', name: 'Finch', box: [0, 0, 1, 1] }]);
    const corners = Array.from({ length: 120 }, (_, n) => {
      const turn = (2 * Math.PI * n) / 120;
      return at(-2 + 7 * Math.cos(turn), 7 * Math.sin(turn));
    });
    map.areas.features[0]!.geometry.coordinates = [[...corners, corners[0]!]];
    serve([[DRAFT, map]]);
    const screen = await open();
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    await expect.poll(() => screen.getByTestId('area-handle').all().length).toBe(3);
    const points = screen.getByTestId('area-points').element().getAttribute('d')!;
    expect(points.match(/M/g)).toHaveLength(117);
    const rows = () => screen.getByTestId('area-corners').getByRole('button').all().length;
    expect(rows()).toBe(50);
    await expect.element(panel(screen)).toMatchTextContent(/1 to 50 of 120/);
    // Taken on the picture, the list turns to it.
    const [x, y] = onScreen(screen, -9, 0);
    pointer(screen, 'pointerdown', [x, y]);
    pointer(screen, 'pointerup', [x, y]);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 61 of 120/);
    await expect.element(panel(screen)).toMatchTextContent(/51 to 100 of 120/);
    await expect
      .element(screen.getByTestId('area-corners').getByRole('button', { pressed: true }))
      .toMatchTextContent(/^Corner 61/);
    await expectAccessible('page wayfinding places, drawing a room (light)');
    // Turned by hand, then another corner, then the one it was turned from.
    const pages = screen.getByRole('navigation', { name: 'Pages of corners' });
    await pages.getByRole('button', { name: /Previous/ }).click();
    await expect.element(panel(screen)).toMatchTextContent(/1 to 50 of 120/);
    await screen
      .getByTestId('area-corners')
      .getByRole('button', { name: /^Corner 1\b/ })
      .first()
      .click();
    await expect.element(panel(screen)).toMatchTextContent(/Corner 1 of 120/);
    // The page has scrolled.
    const there = onScreen(screen, -9, 0);
    pointer(screen, 'pointerdown', there);
    pointer(screen, 'pointerup', there);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 61 of 120/);
    await expect.element(panel(screen)).toMatchTextContent(/51 to 100 of 120/);
  });

  it('T24: asks before a drawing is lost by Cancel, Escape, another version or a link, by name', async () => {
    serve([
      [DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])],
      [PUBLISHED, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])],
    ]);
    const screen = await open();
    const question = screen.getByTestId('area-losing');
    const answer = async (which: 'confirm' | 'cancel', says: RegExp) => {
      await expect.element(question).toBeVisible();
      await expect.element(question).toMatchTextContent(says);
      await held();
      await screen.getByTestId(`area-losing-${which}`).click();
      await expect.element(question).not.toBeVisible();
    };
    const escape = (from: Element) =>
      from.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    // Two corners are soon put again.
    await trace(screen);
    await clickAt(screen, -2, 1);
    await clickAt(screen, 4, 1);
    await screen.getByTestId('area-cancel').click();
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect.element(question).not.toBeVisible();

    await trace(screen);
    await clickAt(screen, -2, 1);
    await clickAt(screen, 4, 1);
    await clickAt(screen, 4, 8);
    await screen.getByTestId('area-cancel').click();
    await answer('cancel', /“New room”.*lost if you stop drawing/);
    await expect.element(panel(screen)).toMatchTextContent(/Corner 4/);
    // Escape asks as well, also from a button that zooms.
    const zoom = screen.getByTestId('places-zoom-in').element() as HTMLElement;
    zoom.focus();
    escape(zoom);
    await answer('confirm', /“New room”/);
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await expect.poll(focused).toBe('areas-add');

    // Three corners, one of which is being typed anew.
    await trace(screen);
    await typeAll(screen, [
      [-2, 1],
      [4, 1],
      [4, 8],
    ]);
    await field(screen, 1, 'east').fill('');
    escape(document.body);
    await answer('confirm', /“New room”/);
    await expect.element(panel(screen)).not.toBeInTheDocument();

    // A room that is there, from the first corner that is changed.
    await inspect(screen, /Finch/);
    await screen.getByTestId('area-draw').click();
    await screen.getByTestId('area-single').click();
    escape(document.body);
    await expect.element(panel(screen)).not.toBeInTheDocument();
    await screen.getByTestId('area-draw').click();
    await field(screen, 1, 'east').fill('-5');
    escape(document.body);
    await answer('cancel', /“Finch”/);
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await answer('cancel', /“Finch”.*lost if you open another version/);
    await expect.element(field(screen, 1, 'east')).toHaveValue('-5');
    await screen.getByRole('link', { name: /Map 1/ }).click();
    const leave = screen.getByTestId('leave-dialog');
    await expect.element(leave).toMatchTextContent(/The changes to “Finch” are not saved/);
    await held();
    await screen.getByTestId('leave-dialog-cancel').click();
    await expect.element(panel(screen)).toBeVisible();
    await screen.getByTestId('places-start-from').selectOptions(PUBLISHED.id);
    await answer('confirm', /“Finch”/);
    await expect.element(panel(screen)).not.toBeInTheDocument();
  });

  it('is readable in dark, and shows a drawing to a scan', async () => {
    serve([[DRAFT, floor([{ ref: 'finch', name: 'Finch', box: [-12, 1, -4, 8] }])]]);
    const screen = await open();
    await begin(screen);
    await type(screen, [-6, 2, 2, 6]);
    await expect.poll(found(screen)).toMatch(/cut across/);
    for (const scheme of ['light', 'dark'] as const) {
      await emulateColorScheme(scheme);
      try {
        await expectAccessible(`page wayfinding places, drawing a room (${scheme})`);
      } finally {
        await emulateColorScheme(null);
      }
    }
  });
});

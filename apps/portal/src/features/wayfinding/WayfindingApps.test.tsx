/**
 * Apps › Wayfinding, the Wayfinding apps (CMS-117, step 3.4; docs/wayfinding-plan.md sections 6.2
 * and 6.5): the list beside the maps and its dialogs, by role and with the organisation's switch
 * on and off; the plain choices for the place and the direction; the preview and its words; every
 * refusal of the API at its field; and the notice on a map's page for screens that show an older
 * version. The maps are INVENTED (wayfinding.test-support.ts): the hidden plant room of the yard
 * must never be offered, named or shown.
 */
import type {
  LicenceSummary,
  PushPlanResponse,
  Role,
  WayfindingAppDto,
  WayfindingMapDto,
} from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { wayfindingApp } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import {
  ACTIVE_LICENCE,
  HELD_LICENCE,
  LOCKED_LICENCE,
  sessionFor,
  WARNED_LICENCE,
} from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { WayfindingMapPage } from './WayfindingMapPage.tsx';
import { WayfindingMapsPage } from './WayfindingMapsPage.tsx';
import {
  inventedMap,
  LINK_TOKEN,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  listSites: vi.fn(),
  listWayfindingMaps: vi.fn(),
  getWayfindingMap: vi.fn(),
  getWayfindingVersionDocument: vi.fn(),
  listWayfindingVersions: vi.fn(),
  listWayfindingLinks: vi.fn(),
  listWayfindingApps: vi.fn(),
  createWayfindingApp: vi.fn(),
  patchWayfindingApp: vi.fn(),
  deleteWayfindingApp: vi.fn(),
  getWayfindingMapScreens: vi.fn(),
  patchWayfindingMap: vi.fn(),
  deleteWayfindingMap: vi.fn(),
  withdrawWayfindingMap: vi.fn(),
  revokeWayfindingLink: vi.fn(),
}));
const openPush = vi.hoisted(() => vi.fn<PushContextValue['openPush']>());
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({
    title,
    actions,
    children,
  }: {
    readonly title: string;
    readonly actions?: ReactNode;
    readonly children: ReactNode;
  }) => (
    <main id="main" tabIndex={-1}>
      <h1>{title}</h1>
      {actions}
      {children}
    </main>
  ),
}));

const PUBLISHED = wayfindingVersion(1, {
  status: 'published',
  publishedAt: '2026-12-18T02:00:00.000Z',
});
const MAP: WayfindingMapDto = wayfindingMap(1, {
  name: 'Campus yard',
  publishedVersionId: PUBLISHED.id,
  versionCount: 1,
  activeLinkCount: 1,
});
const WITHDRAWN: WayfindingMapDto = wayfindingMap(2, { name: 'Old annex' });
const SIGN = wayfindingLink(1, { label: 'Main entrance sign' });
const OLD_SIGN = wayfindingLink(2, { label: 'Gate sign', revokedAt: '2026-12-19T04:00:00.000Z' });

const FOYER: WayfindingAppDto = wayfindingApp(31, {
  name: 'Foyer map',
  description: 'Beside the lifts',
  mapId: MAP.id,
  hereRef: 'kiosk',
  facingDegrees: 90,
  categories: ['food'],
  linkId: SIGN.id,
  usageCount: 1,
});
const ANNEX: WayfindingAppDto = wayfindingApp(32, {
  name: 'Annex map',
  mapId: WITHDRAWN.id,
  hereRef: 'kiosk',
});

function serve(apps: WayfindingAppDto[] = [FOYER, ANNEX]) {
  api.listSites.mockResolvedValue([]);
  api.listWayfindingMaps.mockResolvedValue([MAP, WITHDRAWN]);
  api.listWayfindingApps.mockResolvedValue(apps);
  api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
  api.listWayfindingLinks.mockResolvedValue([SIGN, OLD_SIGN]);
  api.getWayfindingMap.mockResolvedValue(MAP);
  api.listWayfindingVersions.mockResolvedValue([PUBLISHED]);
  api.getWayfindingMapScreens.mockResolvedValue({
    current: 0,
    older: 0,
    olderScreens: [],
    screens: [],
  });
}

/** The push plan the context holds; a test that swaps it makes the page read again. */
let pushPlan: PushPlanResponse | null = null;
const PUSH_PLAN: PushPlanResponse = { items: [], pendingCount: 0 };
const pushValue = (): PushContextValue => ({
  plan: pushPlan,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush,
  refreshPending: () => undefined,
});

function frame(
  role: Role,
  on: boolean,
  element: ReactNode,
  at: string,
  licence: LicenceSummary = ACTIVE_LICENCE,
) {
  return (
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: false,
          wayfinding: on,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
        licence,
      })}
    >
      <ToastProvider>
        <PushContext value={pushValue()}>
          <MemoryRouter initialEntries={[at]}>
            <Routes>
              <Route
                path={at === '/apps/wayfinding' ? '/apps/wayfinding' : '/apps/wayfinding/:id'}
                element={element}
              />
              <Route path="*" element={<p>Elsewhere</p>} />
            </Routes>
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </AuthenticatedProvider>
  );
}

const openList = (role: Role, on = true, licence?: LicenceSummary) =>
  render(frame(role, on, <WayfindingMapsPage />, '/apps/wayfinding', licence));
const openMap = (role: Role, on = true, licence?: LicenceSummary) =>
  render(frame(role, on, <WayfindingMapPage />, `/apps/wayfinding/${MAP.id}`, licence));

const shows = async (locator: Locator, text: string) => {
  await expect.poll(() => locator.query()?.textContent ?? '').toContain(text);
};

/** The app list's own table, so that the maps' rows are not read by mistake. */
const appRow = (screen: Awaited<ReturnType<typeof openList>>, app: WayfindingAppDto) =>
  screen.getByTestId(`wayfinding-app-row-${app.id}`);

beforeEach(() => {
  pushPlan = null;
  serve();
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('the list of Wayfinding apps, beside the maps', () => {
  it('shows every member the apps, with the map each names and no place, and no control to a Viewer', async () => {
    const screen = await openList('viewer');
    await expect.element(appRow(screen, FOYER)).toBeVisible();
    await shows(appRow(screen, FOYER), 'Campus yard');
    await shows(appRow(screen, FOYER), 'East');
    await shows(appRow(screen, FOYER), 'Beside the lifts');
    // The place's reference is the app's own business: the list never shows it.
    expect(document.body.textContent).not.toContain('kiosk');
    expect(screen.getByTestId('wayfinding-apps-add').query()).toBeNull();
    expect(screen.getByTestId('wayfinding-app-menu').query()).toBeNull();
  });

  it('gives an Editor Add, Edit and Delete', async () => {
    const screen = await openList('editor');
    await expect.element(appRow(screen, FOYER)).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-apps-add')).toBeVisible();
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await expect.element(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  });

  it('with the switch off still lists the apps and offers Delete, but no Add or Edit', async () => {
    const screen = await openList('editor', false);
    await expect.element(appRow(screen, FOYER)).toBeVisible();
    expect(screen.getByTestId('wayfinding-apps-add').query()).toBeNull();
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Edit' }).query()).toBeNull();
  });

  it('says that an app whose map was withdrawn cannot be edited until it names a published map', async () => {
    const screen = await openList('editor');
    await shows(appRow(screen, ANNEX), 'Old annex');
    await shows(appRow(screen, ANNEX), 'not published');
    await screen.getByRole('button', { name: `Actions for ${ANNEX.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('wayfinding-app-edit-dialog');
    await shows(dialog, 'cannot be changed');
    await shows(dialog, 'until it names a published map');
  });

  it('is empty in words that fit the role', async () => {
    serve([]);
    const editor = await openList('editor');
    await shows(editor.getByTestId('wayfinding-apps-empty'), 'No Wayfinding apps yet.');
    await expect.element(editor.getByTestId('wayfinding-apps-add')).toBeVisible();
  });
});

describe('adding a Wayfinding app', () => {
  /** Opens the dialog and waits for the chosen map's places and links. */
  async function openAdd() {
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-apps-add').click();
    const dialog = screen.getByTestId('wayfinding-app-add-dialog');
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    return { screen, dialog };
  }

  it('offers the places by name and level, never a hidden one, and says nothing of the hidden plant room', async () => {
    const { dialog } = await openAdd();
    const options = Array.from(
      document.querySelectorAll('[data-testid="wayfinding-app-place"] option'),
      (option) => option.textContent,
    );
    expect(options).toEqual(
      expect.arrayContaining(['Front gate (Ground)', 'Visitor kiosk (Ground)']),
    );
    expect(options.join('|')).not.toMatch(/plant/i);
    expect(document.body.textContent).not.toMatch(/plant/i);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toBeVisible();
  });

  it('chooses the direction by name, with the degrees beside it, each following the other', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-facing').selectOptions('225');
    await expect.element(dialog.getByTestId('wayfinding-app-degrees')).toHaveValue('225');
    await dialog.getByTestId('wayfinding-app-degrees').fill('100');
    await expect.element(dialog.getByTestId('wayfinding-app-facing')).toHaveValue('other');
    await dialog.getByTestId('wayfinding-app-degrees').fill('90');
    await expect.element(dialog.getByTestId('wayfinding-app-facing')).toHaveValue('90');
  });

  it('draws the preview and says what it shows in words beside it', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-facing').selectOptions('90');
    const words = dialog.getByTestId('wayfinding-app-preview-words');
    await shows(words, 'Campus yard. The screen stands at Visitor kiosk on Ground, facing East.');
    await shows(words, 'Its directory lists');
    await shows(words, 'shows no code');
    const preview = dialog.getByTestId('wayfinding-screen-preview');
    await expect.element(preview).toHaveAttribute('data-state', 'drawn');
    await expect.element(preview).toHaveAttribute('aria-hidden', 'true');
    await expect.poll(() => preview.query()?.textContent ?? '').toContain('You are here');
    // The picture has the proportions of a landscape screen, or of a portrait one on request.
    const box = dialog.getByTestId('wayfinding-app-preview-box');
    await expect.element(box).toHaveAttribute('data-orientation', 'landscape');
    await dialog.getByRole('radio', { name: 'Portrait screen' }).click();
    await expect.element(box).toHaveAttribute('data-orientation', 'portrait');
  });

  it('draws the screen once for a direction typed key by key, when the typing pauses', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    const degrees = dialog.getByTestId('wayfinding-app-degrees');
    await degrees.fill('1');
    const preview = dialog.getByTestId('wayfinding-screen-preview');
    await expect.poll(() => preview.query()?.textContent ?? '').toContain('You are here');
    let drawn = 0;
    const watch = new MutationObserver((records) => {
      drawn += records.filter((record) => record.addedNodes.length > 0).length;
    });
    watch.observe(preview.element(), { childList: true });
    // Two keys, 18 and then 180 degrees: at a map's limits each drawing holds the tab for most of
    // a second, so one drawn at every key makes typing stall.
    await userEvent.type(degrees, '80');
    await expect.element(degrees).toHaveValue('180');
    await shows(dialog.getByTestId('wayfinding-app-preview-words'), 'facing South');
    await expect.poll(() => drawn).toBeGreaterThan(0);
    expect(drawn).toBe(1);
    watch.disconnect();
  });

  it('draws a link’s code from its address, and nowhere else shows the token', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-link').selectOptions(SIGN.id);
    await shows(
      dialog.getByTestId('wayfinding-app-preview-words'),
      'its code opens the map on a phone',
    );
    expect(document.body.textContent).not.toContain(LINK_TOKEN);
    // A revoked link is not offered to a new app.
    const options = Array.from(
      document.querySelectorAll('[data-testid="wayfinding-app-link"] option'),
      (option) => option.textContent ?? '',
    );
    expect(options.join('|')).not.toContain('Gate sign');
  });

  it('sends the choices, the categories none chosen meaning all, and shows the app added', async () => {
    api.createWayfindingApp.mockResolvedValue({ ...FOYER, name: 'Lobby map' });
    const { screen, dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-facing').selectOptions('90');
    await dialog.getByRole('checkbox', { name: 'Food and drink' }).click();
    await dialog.getByTestId('wayfinding-app-link').selectOptions(SIGN.id);
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    expect(api.createWayfindingApp).toHaveBeenCalledWith({
      name: 'Lobby map',
      mapId: MAP.id,
      hereRef: 'kiosk',
      facingDegrees: 90,
      categories: ['food'],
      linkId: SIGN.id,
    });
    await expect.element(screen.getByText('Lobby map added')).toBeVisible();
  });

  it('checks the form before it sends anything', async () => {
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-apps-add').click();
    const dialog = screen.getByTestId('wayfinding-app-add-dialog');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect.element(dialog.getByText('Enter a name.')).toBeVisible();
    await expect.element(dialog.getByText('Choose one of your published maps.')).toBeVisible();
    expect(api.createWayfindingApp).not.toHaveBeenCalled();
  });

  it('shows each refusal of the API at its field, in the API’s own sentence', async () => {
    api.createWayfindingApp.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The Wayfinding app is not valid.',
        fromApi: true,
        details: [
          { path: 'hereRef', message: 'Choose a place visitors can see on the published map.' },
          { path: 'linkId', message: 'Choose a link of this map that is not revoked.' },
        ],
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    const place = dialog.getByTestId('wayfinding-app-place-field');
    await shows(place, 'Choose a place visitors can see on the published map.');
    await shows(
      dialog.getByTestId('wayfinding-app-link-field'),
      'Choose a link of this map that is not revoked.',
    );
  });

  it('says that wayfinding is switched off when the API refuses the add with 409', async () => {
    api.createWayfindingApp.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'Wayfinding is not switched on for this organisation. Ask TINNOX to turn it on.',
        fromApi: true,
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await shows(dialog, 'Wayfinding is not switched on for this organisation.');
  });
});

describe('editing a Wayfinding app', () => {
  async function openEdit(app: WayfindingAppDto = FOYER) {
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${app.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('wayfinding-app-edit-dialog');
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue(app.name);
    return { screen, dialog };
  }

  it('sends only the name when only the name changed, and keeps the stored place', async () => {
    api.patchWayfindingApp.mockResolvedValue({ ...FOYER, name: 'Lift lobby' });
    const { dialog } = await openEdit();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveValue('kiosk');
    await dialog.getByTestId('wayfinding-app-name').fill('Lift lobby');
    await dialog.getByTestId('wayfinding-app-edit-submit').click();
    expect(api.patchWayfindingApp).toHaveBeenCalledWith(FOYER.id, { name: 'Lift lobby' });
  });

  it('shows a link revoked since, where the member can change it, when a name-only edit is refused for it', async () => {
    const revoked = { ...FOYER, linkId: OLD_SIGN.id };
    serve([revoked]);
    api.patchWayfindingApp.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The Wayfinding app is not valid.',
        fromApi: true,
        details: [{ path: 'linkId', message: 'Choose a link of this map that is not revoked.' }],
      }),
    );
    const { dialog } = await openEdit(revoked);
    await expect.element(dialog.getByTestId('wayfinding-app-link')).not.toBeDisabled();
    // The revoked link is still the one chosen, and says so; a new one can be chosen instead.
    await expect.element(dialog.getByTestId('wayfinding-app-link')).toHaveValue(OLD_SIGN.id);
    await shows(dialog.getByTestId('wayfinding-app-link-field'), 'Gate sign (revoked)');
    await dialog.getByTestId('wayfinding-app-name').fill('Lift lobby');
    await dialog.getByTestId('wayfinding-app-edit-submit').click();
    await shows(
      dialog.getByTestId('wayfinding-app-link-field'),
      'Choose a link of this map that is not revoked.',
    );
    api.patchWayfindingApp.mockResolvedValue({ ...revoked, linkId: SIGN.id });
    await dialog.getByTestId('wayfinding-app-link').selectOptions(SIGN.id);
    await dialog.getByTestId('wayfinding-app-edit-submit').click();
    expect(api.patchWayfindingApp).toHaveBeenLastCalledWith(FOYER.id, {
      name: 'Lift lobby',
      linkId: SIGN.id,
    });
  });

  it('names a stored place that is no longer public as such, without its reference', async () => {
    const hidden = { ...FOYER, hereRef: 'plant' };
    serve([hidden]);
    const { dialog } = await openEdit(hidden);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await shows(dialog.getByTestId('wayfinding-app-place-field'), 'no longer on the published map');
    // Neither the text nor an attribute of the page holds the hidden place's reference.
    const values = Array.from(document.querySelectorAll('option'), (option) => option.value);
    expect(values.join('|')).not.toMatch(/plant/i);
    expect(document.body.textContent).not.toMatch(/plant/i);
  });
});

describe('deleting a Wayfinding app', () => {
  async function openDelete() {
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    return screen.getByTestId('wayfinding-app-delete-dialog');
  }

  it('says that screens keep it until their next push, and deletes', async () => {
    api.deleteWayfindingApp.mockResolvedValue(undefined);
    const dialog = await openDelete();
    await shows(
      dialog,
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
    await dialog.getByRole('button', { name: 'Delete Wayfinding app' }).click();
    expect(api.deleteWayfindingApp).toHaveBeenCalledWith(FOYER.id);
  });

  it('names the playlists that still hold it when the API refuses', async () => {
    api.deleteWayfindingApp.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'app_in_use',
        message: 'This Wayfinding app is used in a playlist. Remove it from the playlist first.',
        fromApi: true,
        details: [{ path: 'playlist', message: 'Foyer loop' }],
      }),
    );
    const dialog = await openDelete();
    await dialog.getByRole('button', { name: 'Delete Wayfinding app' }).click();
    await shows(dialog, 'This Wayfinding app is used in a playlist.');
    await shows(dialog.getByTestId('wayfinding-app-delete-playlists'), 'Foyer loop');
  });

  it('opens again without the refusal of the time before', async () => {
    api.deleteWayfindingApp.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'app_in_use',
        message: 'This Wayfinding app is used in a playlist. Remove it from the playlist first.',
        fromApi: true,
        details: [{ path: 'playlist', message: 'Foyer loop' }],
      }),
    );
    const screen = await openList('editor');
    const open = async () => {
      await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
    };
    await open();
    const dialog = screen.getByTestId('wayfinding-app-delete-dialog');
    await dialog.getByRole('button', { name: 'Delete Wayfinding app' }).click();
    await shows(dialog, 'Foyer loop');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    // The app may have been taken out of the playlist since: the refusal was of that press.
    await open();
    await expect
      .element(dialog.getByRole('button', { name: 'Delete Wayfinding app' }))
      .toBeVisible();
    expect(dialog.query()?.textContent).not.toContain('Foyer loop');
  });
});

describe('the notice on a map’s page: screens given an older version', () => {
  const lobby = { id: WID(7), name: 'Lobby screen' };
  const one = { current: 0, older: 1, olderScreens: [lobby], screens: ['Lobby screen'] };
  const note = (screen: Awaited<ReturnType<typeof openMap>>) =>
    screen.getByTestId('wayfinding-older-screens');

  it('says nothing while no screen has been given an older version', async () => {
    const screen = await openMap('editor');
    await expect.element(screen.getByRole('heading', { level: 1, name: MAP.name })).toBeVisible();
    await expect.poll(() => api.getWayfindingMapScreens.mock.calls.length).toBeGreaterThan(0);
    expect(note(screen).query()).toBeNull();
  });

  it('names one screen, says screens keep their version until the push, and offers the push of it', async () => {
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('editor');
    await shows(note(screen), '1 screen has been given an older version of this map.');
    await shows(note(screen), 'Push it to give it the version published now.');
    await shows(
      note(screen),
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
    await expect
      .element(note(screen).getByRole('link', { name: 'Lobby screen' }))
      .toHaveAttribute('href', `/screens/${WID(7)}`);
    await screen.getByTestId('wayfinding-older-screens-push').click();
    expect(openPush).toHaveBeenCalledWith({ only: [WID(7)] });
  });

  it('counts the screens it does not name, and then offers the push of every screen', async () => {
    api.getWayfindingMapScreens.mockResolvedValue({
      current: 2,
      older: 8,
      olderScreens: Array.from({ length: 5 }, (_, n) => ({
        id: WID(10 + n),
        name: `Screen ${String(n + 1)}`,
      })),
      screens: Array.from({ length: 10 }, (_, n) => `Screen ${String(n + 1)}`),
    });
    const screen = await openMap('editor');
    await shows(note(screen), '8 screens have been given an older version of this map.');
    await shows(note(screen), 'Screen 5');
    await shows(note(screen), 'and 3 more');
    await screen.getByTestId('wayfinding-older-screens-push').click();
    expect(openPush).toHaveBeenCalledWith({});
  });

  it('shows a Viewer the notice and no push', async () => {
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('viewer');
    await shows(note(screen), '1 screen has been given an older version');
    // A fact, with no instruction the Viewer cannot follow (SCR-18).
    expect(note(screen).query()?.textContent).not.toContain('Push it');
    expect(screen.getByTestId('wayfinding-older-screens-push').query()).toBeNull();
  });

  it('for a map with nothing published says the screens still have it, and promises no new version', async () => {
    const withdrawn = { ...MAP, publishedVersionId: null };
    api.getWayfindingMap.mockResolvedValue(withdrawn);
    api.listWayfindingVersions.mockResolvedValue([]);
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('editor');
    await shows(note(screen), '1 screen still has this map, which is not published now.');
    await shows(note(screen), 'on showing it until it is given other content and pushed.');
    expect(note(screen).query()?.textContent).not.toContain('version published now');
    expect(screen.getByTestId('wayfinding-older-screens-push').query()).toBeNull();
  });

  it('while wayfinding is switched off says a push is refused, and offers none', async () => {
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('owner', false);
    await shows(note(screen), '1 screen has been given an older version of this map.');
    await shows(note(screen), 'a push to this screen is refused until TINNOX turns it on');
    expect(note(screen).query()?.textContent).not.toContain('version published now');
    expect(screen.getByTestId('wayfinding-older-screens-push').query()).toBeNull();
  });

  it('is read again when the push plan changes, so it clears after the push it asked for', async () => {
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('editor');
    await shows(note(screen), '1 screen has been given');
    api.getWayfindingMapScreens.mockResolvedValue({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Lobby screen'],
    });
    pushPlan = { ...PUSH_PLAN };
    await screen.rerender(
      frame('editor', true, <WayfindingMapPage />, `/apps/wayfinding/${MAP.id}`),
    );
    await expect.poll(() => note(screen).query()).toBeNull();
  });

  it('says nothing of the screens once a read after a push or a publish has failed', async () => {
    api.getWayfindingMapScreens.mockResolvedValue(one);
    const screen = await openMap('editor');
    await shows(note(screen), '1 screen has been given');
    // The count was of the plan before: after a push it may be none, after a publish all.
    const reads = api.getWayfindingMapScreens.mock.calls.length;
    api.getWayfindingMapScreens.mockRejectedValue(new Error('down'));
    pushPlan = { ...PUSH_PLAN };
    await screen.rerender(
      frame('editor', true, <WayfindingMapPage />, `/apps/wayfinding/${MAP.id}`),
    );
    await expect.poll(() => api.getWayfindingMapScreens.mock.calls.length).toBeGreaterThan(reads);
    await expect.poll(() => note(screen).query()).toBeNull();
  });
});

describe('the wording of a withdrawal, a deletion and a revocation', () => {
  it('says on the map’s page that a revoked link’s screens keep its code until the push', async () => {
    const screen = await openMap('owner');
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Revoke' }).click();
    const dialog = screen.getByTestId('wayfinding-revoke-dialog');
    await shows(
      dialog,
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
    // A push of an app whose link is revoked is refused (`wayfinding_link_unavailable`).
    await shows(
      dialog.getByTestId('wayfinding-revoke-screens'),
      'keeps the dead code, and a push to it is refused, until its Wayfinding app names another link or none.',
    );
  });
});

// While every screen shows the holding screen, "Screens keep showing…" is true only of what
// follows the hold (Michael, 25 December 2026).
describe('the wording about screens while the organisation is on hold', () => {
  const KEEP = 'Screens keep showing what their last push gave them until they are pushed again.';
  const ON_HOLD =
    'Your screens are on hold now. What follows is about what they show when the hold ends.';
  const fromMenu = async (
    screen: Awaited<ReturnType<typeof openMap>>,
    of: string,
    item: string,
  ) => {
    await screen.getByRole('button', { name: `Actions for ${of}` }).click();
    await screen.getByRole('menuitem', { name: item }).click();
  };
  const PLACES = [
    {
      where: 'the notice of older screens, to a Viewer',
      open: async (licence: LicenceSummary) => {
        api.getWayfindingMapScreens.mockResolvedValue({
          current: 1,
          older: 1,
          olderScreens: [{ id: WID(7), name: 'Lobby screen' }],
          screens: ['Hall screen', 'Lobby screen'],
        });
        return (await openMap('viewer', true, licence)).getByTestId('wayfinding-older-screens');
      },
    },
    {
      where: 'the withdrawal of a map',
      open: async (licence: LicenceSummary) => {
        const screen = await openMap('owner', true, licence);
        await screen.getByTestId('wayfinding-version-withdraw').click();
        return screen.getByTestId('wayfinding-withdraw-screens');
      },
    },
    {
      where: 'the deletion of a map',
      open: async (licence: LicenceSummary) => {
        const screen = await openMap('owner', true, licence);
        await screen.getByTestId('wayfinding-delete').click();
        return screen.getByTestId('wayfinding-delete-screens');
      },
    },
    {
      where: 'the revocation of a link',
      open: async (licence: LicenceSummary) => {
        const screen = await openMap('owner', true, licence);
        await fromMenu(screen, 'Main entrance sign', 'Revoke');
        return screen.getByTestId('wayfinding-revoke-screens');
      },
    },
    {
      where: 'the deletion of a Wayfinding app',
      open: async (licence: LicenceSummary) => {
        const screen = await openList('editor', true, licence);
        await fromMenu(screen, FOYER.name, 'Delete');
        return screen.getByTestId('wayfinding-app-delete-dialog');
      },
    },
  ];

  it.each(PLACES)('$where: says first that the screens are on hold', async ({ open }) => {
    await shows(await open(HELD_LICENCE), `${ON_HOLD} ${KEEP}`);
  });

  it.each(PLACES)('$where: says nothing of a hold before one starts', async ({ open }) => {
    for (const licence of [ACTIVE_LICENCE, LOCKED_LICENCE, WARNED_LICENCE]) {
      const place = await open(licence);
      await shows(place, KEEP);
      expect(place.query()?.textContent).not.toContain('on hold');
      await cleanup();
    }
  });
});

const MAP_B: WayfindingMapDto = wayfindingMap(3, {
  name: 'Annex yard',
  publishedVersionId: WID(203),
});

const refusalOf = (...details: { path: string; message: string }[]) =>
  new ApiRequestError({
    status: 400,
    code: 'validation_failed',
    message: 'The Wayfinding app is not valid.',
    fromApi: true,
    details,
  });

describe('the form: focus on a refusal, the degrees, the places and the states of its reads', () => {
  async function openAdd(role: Role = 'editor') {
    const screen = await openList(role);
    await screen.getByTestId('wayfinding-apps-add').click();
    return { screen, dialog: screen.getByTestId('wayfinding-app-add-dialog') };
  }
  async function chooseMap(dialog: Locator, id = MAP.id) {
    await dialog.getByTestId('wayfinding-app-map').selectOptions(id);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
  }
  async function openEdit(app: WayfindingAppDto) {
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${app.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    return screen.getByTestId('wayfinding-app-edit-dialog');
  }

  it('moves focus to the first field that needs a change when Save is refused by the form’s own check', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveFocus();
    await expect
      .element(dialog.getByTestId('wayfinding-app-name'))
      .toHaveAttribute('aria-invalid', 'true');
  });

  it('puts the degrees’ error on the exact-direction field, with focus, and none on the compass select', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-degrees').fill('400');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    const degrees = dialog.getByTestId('wayfinding-app-degrees');
    await expect.element(degrees).toHaveFocus();
    await expect.element(degrees).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(degrees)
      .toHaveAccessibleDescription(/Enter a whole number of degrees from 0 to 359\./);
    await expect
      .element(dialog.getByTestId('wayfinding-app-facing'))
      .not.toHaveAttribute('aria-invalid');
    expect(api.createWayfindingApp).not.toHaveBeenCalled();
  });

  it('moves focus to the field the API refused, and reads the maps and places again when it refused one of them', async () => {
    api.createWayfindingApp.mockRejectedValue(
      refusalOf({
        path: 'hereRef',
        message: 'Choose a place visitors can see on the published map.',
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    const mapReads = api.listWayfindingMaps.mock.calls.length;
    const documentReads = api.getWayfindingVersionDocument.mock.calls.length;
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveFocus();
    await expect.poll(() => api.listWayfindingMaps.mock.calls.length).toBeGreaterThan(mapReads);
    await expect
      .poll(() => api.getWayfindingVersionDocument.mock.calls.length)
      .toBeGreaterThan(documentReads);
    // What the member typed is still there.
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('Lobby map');
  });

  it('keeps the places while they are read again after a refusal, so focus reaches the refused place on a slow line', async () => {
    api.createWayfindingApp.mockRejectedValue(
      refusalOf({
        path: 'hereRef',
        message: 'Choose a place visitors can see on the published map.',
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByRole('radio', { name: 'Portrait screen' }).click();
    // The map's document, read again after the refusal, does not answer yet.
    api.getWayfindingVersionDocument.mockReturnValue(new Promise(() => undefined));
    const documentReads = api.getWayfindingVersionDocument.mock.calls.length;
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect
      .poll(() => api.getWayfindingVersionDocument.mock.calls.length)
      .toBeGreaterThan(documentReads);
    const place = dialog.getByTestId('wayfinding-app-place');
    await expect.element(place).toHaveFocus();
    await expect.element(place).toHaveValue('kiosk');
    // The shape of the preview the member chose is kept too.
    await expect
      .element(dialog.getByTestId('wayfinding-app-preview-box'))
      .toHaveAttribute('data-orientation', 'portrait');
  });

  it('keeps focus on the refused place when the re-read brings a newly published version', async () => {
    api.createWayfindingApp.mockRejectedValue(
      refusalOf({
        path: 'hereRef',
        message: 'Choose a place visitors can see on the published map.',
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    // Another version was published since: that is why the place was refused.
    const NEXT = WID(299);
    // Both answers come after focus has gone to the refused field.
    const later = <T,>(value: T) =>
      new Promise<T>((resolve) => {
        setTimeout(() => {
          resolve(value);
        }, 100);
      });
    api.listWayfindingMaps.mockImplementation(() =>
      later([{ ...MAP, publishedVersionId: NEXT }, WITHDRAWN]),
    );
    api.getWayfindingVersionDocument.mockImplementation(() => later(inventedMap()));
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect
      .poll(() =>
        api.getWayfindingVersionDocument.mock.calls.some(([, version]) => version === NEXT),
      )
      .toBe(true);
    const place = dialog.getByTestId('wayfinding-app-place');
    await expect.element(place).not.toBeDisabled();
    await expect.element(place).toHaveFocus();
  });

  it('says that the places and links could not be read again after a refusal, keeps the ones read before, and tries again', async () => {
    api.createWayfindingApp.mockRejectedValue(
      refusalOf({
        path: 'hereRef',
        message: 'Choose a place visitors can see on the published map.',
      }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    api.listWayfindingLinks.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    const placeField = dialog.getByTestId('wayfinding-app-place-field');
    const linkField = dialog.getByTestId('wayfinding-app-link-field');
    await shows(placeField, 'The places could not be read again');
    await shows(linkField, 'The links could not be read again');
    // What was read before is still offered, and the refused field keeps focus.
    const place = dialog.getByTestId('wayfinding-app-place');
    await expect.element(place).not.toBeDisabled();
    await expect.element(place).toHaveFocus();
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    api.listWayfindingLinks.mockResolvedValue([SIGN, OLD_SIGN]);
    await placeField.getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(() => placeField.query()?.textContent ?? '')
      .not.toContain('could not be read');
    await expect
      .poll(() => linkField.query()?.textContent ?? '')
      .not.toContain('could not be read');
  });

  it('chooses the place the map spells, whatever case the app stored it in', async () => {
    const dialog = await openEdit({ ...FOYER, hereRef: 'KIOSK' });
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveValue('kiosk');
  });

  it('offers “Another direction” only while the degrees are no point of the compass', async () => {
    const { dialog } = await openAdd();
    await chooseMap(dialog);
    const other = dialog.getByRole('option', { name: /Another direction/ });
    expect(other.query()).toBeNull();
    await dialog.getByTestId('wayfinding-app-degrees').fill('100');
    await expect.element(other).toBeInTheDocument();
    await dialog.getByTestId('wayfinding-app-degrees').fill('180');
    await expect.element(other).not.toBeInTheDocument();
  });

  it('clears the place and the link when another map is chosen', async () => {
    api.listWayfindingMaps.mockResolvedValue([MAP, MAP_B, WITHDRAWN]);
    const { dialog } = await openAdd();
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-link').selectOptions(SIGN.id);
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP_B.id);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveValue('');
    await expect.element(dialog.getByTestId('wayfinding-app-link')).toHaveValue('');
  });

  it('says that the links could not be read, and does not call a chosen code "no code"', async () => {
    api.listWayfindingLinks.mockRejectedValue(new Error('down'));
    const dialog = await openEdit(FOYER);
    await shows(dialog.getByTestId('wayfinding-app-link-field'), 'The links could not be read.');
    await shows(dialog.getByTestId('wayfinding-app-link'), 'The links could not be loaded');
    await expect.element(dialog.getByTestId('wayfinding-app-link')).toBeDisabled();
    await shows(dialog.getByTestId('wayfinding-app-preview-words'), 'its code could not be read.');
    expect(dialog.getByTestId('wayfinding-app-preview-words').query()?.textContent).not.toContain(
      'shows no code',
    );
  });

  it('says that the code is still being read while the links load', async () => {
    api.listWayfindingLinks.mockReturnValue(new Promise(() => undefined));
    const dialog = await openEdit(FOYER);
    await shows(
      dialog.getByTestId('wayfinding-app-preview-words'),
      'its code is still being read.',
    );
  });

  it('says that the map could not be read when its document fails, not to choose a place', async () => {
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    const dialog = await openEdit(FOYER);
    const words = dialog.getByTestId('wayfinding-app-preview-words');
    await shows(words, 'The map could not be read, so the screen cannot be shown here.');
    expect(words.query()?.textContent).not.toContain('Choose a place');
  });

  it('tells an Editor with no published map who publishes one, not to publish it', async () => {
    api.listWayfindingMaps.mockResolvedValue([WITHDRAWN]);
    const { dialog } = await openAdd('editor');
    const field = dialog.getByTestId('wayfinding-app-map-field');
    await shows(field, 'None of your maps is published yet.');
    // Publishing is for an Admin or Owner (W4): an Editor is told the fact, no instruction.
    await shows(field, 'an Admin or Owner publishes it on the map’s page.');
    expect(field.query()?.textContent).not.toContain('publish a map first');
  });

  it('reads places that could not be read again from the dialog, and keeps what was typed', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    const field = dialog.getByTestId('wayfinding-app-place-field');
    await shows(field, 'The places could not be read.');
    expect(field.query()?.textContent).not.toContain('Close this window');
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    await field.getByRole('button', { name: 'Try again' }).click();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('Lobby map');
  });

  it('holds "Try again" while the places are read, says a second failure, and then gives focus to the field', async () => {
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    const field = dialog.getByTestId('wayfinding-app-place-field');
    const again = field.getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();

    // The retry is on its way: the button says so, and a second press reads nothing more.
    let fail: (reason: Error) => void = () => undefined;
    api.getWayfindingVersionDocument.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const reads = api.getWayfindingVersionDocument.mock.calls.length;
    await again.click();
    await expect.element(again).toHaveAttribute('aria-busy', 'true');
    await again.click({ force: true });
    expect(api.getWayfindingVersionDocument.mock.calls.length).toBe(reads + 1);

    // It fails again: that is said, where a screen reader hears it.
    fail(new Error('still down'));
    await shows(field.getByRole('status'), 'That did not work either.');
    await expect.element(again).not.toHaveAttribute('aria-busy');

    // It succeeds: the button goes, and focus goes to the field, not to the page.
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    await again.click();
    const place = dialog.getByTestId('wayfinding-app-place');
    await expect.element(place).not.toBeDisabled();
    await expect.element(place).toHaveFocus();
    expect(field.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  /** The Add dialog with places that could not be read, and a retry that answers when told to. */
  async function placesNotRead() {
    const { dialog } = await openAdd();
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    const again = dialog
      .getByTestId('wayfinding-app-place-field')
      .getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();
    const place = dialog.getByTestId('wayfinding-app-place');
    const retry = async (meanwhile: () => Promise<void>) => {
      let answer: (value: unknown) => void = () => undefined;
      api.getWayfindingVersionDocument.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      await again.click();
      await expect.element(again).toHaveAttribute('aria-busy', 'true');
      await meanwhile();
      answer(inventedMap());
      await expect.element(place).not.toBeDisabled();
    };
    return { dialog, place, retry };
  }

  it('leaves focus on the field the member went on to while "Try again" was reading', async () => {
    const { dialog, place, retry } = await placesNotRead();
    const name = dialog.getByTestId('wayfinding-app-name');
    await retry(() => name.click());
    await expect.element(name).toHaveFocus();
    await expect.element(place).not.toHaveFocus();
  });

  it('takes no focus when the member pressed plain text while "Try again" was reading', async () => {
    const { dialog, place, retry } = await placesNotRead();
    await retry(() =>
      dialog
        .getByText('Put a published map on a screen, then add it to a playlist like an image.')
        .click(),
    );
    // Long enough for a focus that would come to have come.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(place).not.toHaveFocus();
  });

  it('gives focus to the map when "Try again" finds that the map is no longer published', async () => {
    const { dialog } = await openAdd();
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    const again = dialog
      .getByTestId('wayfinding-app-place-field')
      .getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();
    // Withdrawn since: the fields of the map go, and the button with them.
    api.listWayfindingMaps.mockResolvedValue([{ ...MAP, publishedVersionId: null }, WITHDRAWN]);
    await again.click();
    await expect.poll(() => dialog.getByTestId('wayfinding-app-place').query()).toBeNull();
    await expect.element(dialog.getByTestId('wayfinding-app-map')).toHaveFocus();
  });

  it('says that the maps could not be read again after a refused map, and keeps the maps read before', async () => {
    api.createWayfindingApp.mockRejectedValue(
      refusalOf({ path: 'mapId', message: 'Choose a map that is published.' }),
    );
    const { dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await chooseMap(dialog);
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    api.listWayfindingMaps.mockRejectedValue(new Error('down'));
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    const field = dialog.getByTestId('wayfinding-app-map-field');
    await shows(field, 'The maps could not be read again, so these are the maps read before.');
    await expect.element(field.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect.element(dialog.getByTestId('wayfinding-app-map')).toHaveValue(MAP.id);
  });

  it('reads links that could not be read again from the dialog', async () => {
    api.listWayfindingLinks.mockRejectedValue(new Error('down'));
    const dialog = await openEdit(FOYER);
    const field = dialog.getByTestId('wayfinding-app-link-field');
    await shows(field, 'The links could not be read.');
    api.listWayfindingLinks.mockResolvedValue([SIGN, OLD_SIGN]);
    await field.getByRole('button', { name: 'Try again' }).click();
    await expect.element(dialog.getByTestId('wayfinding-app-link')).not.toBeDisabled();
    await expect.element(dialog.getByTestId('wayfinding-app-link')).toHaveValue(SIGN.id);
  });

  it('names the categories as one group that the form ties its words to', async () => {
    const { dialog } = await openAdd();
    await chooseMap(dialog);
    const group = dialog.getByRole('group', { name: 'Directory categories' });
    await expect.element(group).toBeVisible();
    await expect.element(group).toHaveAccessibleDescription(/none chosen means all of them/);
  });
});

describe('the touch setting of the form (CMS-118)', () => {
  const ON = { idleSeconds: 90, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
  async function openAdd() {
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-apps-add').click();
    const dialog = screen.getByTestId('wayfinding-app-add-dialog');
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby kiosk');
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    return dialog;
  }
  async function openEdit(app: WayfindingAppDto) {
    serve([app]);
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${app.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('wayfinding-app-edit-dialog');
    await expect.element(dialog.getByTestId('wayfinding-app-touch')).toBeVisible();
    return dialog;
  }

  it('is off, says what touch does, and asks for nothing until it is switched on', async () => {
    const dialog = await openAdd();
    const touch = dialog.getByRole('checkbox', { name: /Visitors can use this map by touch/ });
    await expect.element(touch).not.toBeChecked();
    await shows(
      dialog,
      'Visitors can search this map and see a route on the screen. What they search for is not stored or reported.',
    );
    expect(dialog.getByTestId('wayfinding-app-touch-settings').query()).toBeNull();
    await touch.click();
    const limits = dialog.getByTestId('wayfinding-app-touch-limits');
    await shows(limits, 'This version does not speak');
    await shows(limits, 'a player release later than 0.11.0');
    await expect.element(dialog.getByTestId('wayfinding-app-idle')).toHaveValue('60');
  });

  it('warns while no link is chosen, since the kiosk then shows no code', async () => {
    const dialog = await openAdd();
    await dialog.getByTestId('wayfinding-app-touch').click();
    const warning = dialog.getByTestId('wayfinding-app-touch-no-link');
    await shows(warning, 'Visitors cannot take the route with them: choose a link.');
    await dialog.getByTestId('wayfinding-app-link').selectOptions(SIGN.id);
    await expect.element(warning).not.toBeInTheDocument();
  });

  it('says as the size is typed that a small panel is supported one way up only, and a large one at 4K only', async () => {
    const dialog = await openAdd();
    await dialog.getByTestId('wayfinding-app-touch').click();
    const note = dialog.getByTestId('wayfinding-app-panel-note');
    await dialog.getByTestId('wayfinding-app-panel').fill('19');
    await shows(note, 'supported upright (portrait) only');
    await dialog.getByTestId('wayfinding-app-panel').fill('65');
    await shows(note, 'only on a 3840 × 2160 screen');
    await dialog.getByTestId('wayfinding-app-panel').fill('43');
    await expect.element(note).not.toBeInTheDocument();
  });

  it('refuses touch without a size at the field, with focus, then sends whole millimetres', async () => {
    api.createWayfindingApp.mockResolvedValue({ ...FOYER, name: 'Lobby kiosk', touch: ON });
    const dialog = await openAdd();
    await dialog.getByTestId('wayfinding-app-touch').click();
    await dialog.getByTestId('wayfinding-app-idle').fill('20');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    const size = dialog.getByTestId('wayfinding-app-panel');
    await expect.element(size).toHaveFocus();
    await expect.element(size).toHaveAccessibleDescription(/Enter the panel’s size in inches/);
    await expect
      .element(dialog.getByTestId('wayfinding-app-idle'))
      .toHaveAccessibleDescription(/Enter a whole number of seconds from 30 to 180\./);
    expect(api.createWayfindingApp).not.toHaveBeenCalled();
    await size.fill('43');
    await dialog.getByTestId('wayfinding-app-lower-edge').fill('800');
    await dialog.getByTestId('wayfinding-app-idle').fill('90');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect.poll(() => api.createWayfindingApp.mock.calls.length).toBe(1);
    expect(api.createWayfindingApp).toHaveBeenCalledWith(expect.objectContaining({ touch: ON }));
  });

  it('puts the API’s refusal of the size at the size, with focus', async () => {
    api.patchWayfindingApp.mockRejectedValue(
      refusalOf({ path: 'touch.panelDiagonalMm', message: 'The size was refused.' }),
    );
    const dialog = await openEdit({ ...FOYER, touch: ON });
    await expect.element(dialog.getByTestId('wayfinding-app-panel')).toHaveValue('43');
    await dialog.getByTestId('wayfinding-app-panel').fill('55');
    await dialog.getByTestId('wayfinding-app-edit-submit').click();
    const size = dialog.getByTestId('wayfinding-app-panel');
    await expect.element(size).toHaveFocus();
    await expect.element(size).toHaveAccessibleDescription(/The size was refused\./);
  });

  it('switches touch off with nothing else in the change', async () => {
    api.patchWayfindingApp.mockResolvedValue(FOYER);
    const dialog = await openEdit({ ...FOYER, touch: ON });
    await dialog.getByTestId('wayfinding-app-touch').click();
    await dialog.getByTestId('wayfinding-app-edit-submit').click();
    await expect.poll(() => api.patchWayfindingApp.mock.calls.length).toBe(1);
    expect(api.patchWayfindingApp.mock.calls[0]).toContainEqual({ touch: null });
  });
});

describe('one press behind a confirmation: a lost answer, and an answer that it was done already', () => {
  const lost = () =>
    new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });
  const gone = () =>
    new ApiRequestError({ status: 404, code: 'not_found', message: 'Not found.', fromApi: true });

  it('reads the list again after a delete of an app whose answer was lost, and says it could not be confirmed', async () => {
    api.deleteWayfindingApp.mockRejectedValue(lost());
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    const dialog = screen.getByTestId('wayfinding-app-delete-dialog');
    const reads = api.listWayfindingApps.mock.calls.length;
    await dialog.getByRole('button', { name: 'Delete Wayfinding app' }).click();
    await shows(dialog, 'The delete could not be confirmed');
    await expect.poll(() => api.listWayfindingApps.mock.calls.length).toBeGreaterThan(reads);
  });

  it('reads the map again after a delete of it whose answer was lost', async () => {
    api.deleteWayfindingMap.mockRejectedValue(lost());
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-delete').click();
    const dialog = screen.getByTestId('wayfinding-delete-dialog');
    const reads = api.getWayfindingMap.mock.calls.length;
    await dialog.getByRole('button', { name: 'Delete map for good' }).click();
    await shows(dialog, 'The delete could not be confirmed');
    await expect.poll(() => api.getWayfindingMap.mock.calls.length).toBeGreaterThan(reads);
  });

  it('reads the map again after a withdrawal whose answer was lost, and not after one that was refused', async () => {
    api.withdrawWayfindingMap.mockRejectedValueOnce(
      new ApiRequestError({ status: 403, code: 'forbidden', message: 'No.', fromApi: true }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-withdraw').click();
    const dialog = screen.getByTestId('wayfinding-withdraw-dialog');
    const reads = api.getWayfindingMap.mock.calls.length;
    await dialog.getByRole('button', { name: 'Withdraw map' }).click();
    await shows(dialog, 'The map was not withdrawn');
    expect(api.getWayfindingMap.mock.calls.length).toBe(reads);
    api.withdrawWayfindingMap.mockRejectedValueOnce(lost());
    await dialog.getByRole('button', { name: 'Withdraw map' }).click();
    await shows(dialog, 'The withdrawal could not be confirmed');
    await expect.poll(() => api.getWayfindingMap.mock.calls.length).toBeGreaterThan(reads);
    expect(api.withdrawWayfindingMap).toHaveBeenLastCalledWith(MAP.id, PUBLISHED.id);
  });

  it('says that a link was revoked already when the revocation is answered "not found", and reads the links again', async () => {
    api.revokeWayfindingLink.mockRejectedValue(gone());
    const screen = await openMap('owner');
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Revoke' }).click();
    const dialog = screen.getByTestId('wayfinding-revoke-dialog');
    const reads = api.listWayfindingLinks.mock.calls.length;
    await dialog.getByRole('button', { name: 'Revoke link' }).click();
    await expect.element(screen.getByText('This link had already been revoked')).toBeVisible();
    await expect.poll(() => api.listWayfindingLinks.mock.calls.length).toBeGreaterThan(reads);
    await expect.poll(() => dialog.query()?.hasAttribute('open') ?? false).toBe(false);
  });

  it('opens Delete map, Withdraw and Revoke again without the refusal of the time before', async () => {
    const refused = () =>
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'Refused for a reason of that moment.',
        fromApi: true,
      });
    api.deleteWayfindingMap.mockRejectedValue(refused());
    api.withdrawWayfindingMap.mockRejectedValue(refused());
    api.revokeWayfindingLink.mockRejectedValue(refused());
    const screen = await openMap('owner');
    const cases = [
      {
        open: () => screen.getByTestId('wayfinding-delete').click(),
        dialog: 'wayfinding-delete-dialog',
        confirm: 'Delete map for good',
      },
      {
        open: () => screen.getByTestId('wayfinding-version-withdraw').click(),
        dialog: 'wayfinding-withdraw-dialog',
        confirm: 'Withdraw map',
      },
      {
        open: async () => {
          await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
          await screen.getByRole('menuitem', { name: 'Revoke' }).click();
        },
        dialog: 'wayfinding-revoke-dialog',
        confirm: 'Revoke link',
      },
    ];
    for (const { open, dialog: id, confirm } of cases) {
      await open();
      const dialog = screen.getByTestId(id);
      await dialog.getByRole('button', { name: confirm }).click();
      await shows(dialog, 'Refused for a reason of that moment.');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(() => dialog.query()?.hasAttribute('open') ?? false).toBe(false);
      await open();
      await expect.element(dialog.getByRole('button', { name: confirm })).toBeVisible();
      expect(dialog.query()?.textContent, id).not.toContain('Refused for a reason of that moment.');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect.poll(() => dialog.query()?.hasAttribute('open') ?? false).toBe(false);
    }
  });

  it('holds Save of an app until something was changed', async () => {
    const screen = await openList('editor');
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await screen.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = screen.getByTestId('wayfinding-app-edit-dialog');
    const save = dialog.getByTestId('wayfinding-app-edit-submit');
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveValue('kiosk');
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByTestId('wayfinding-app-name').fill('Foyer map, north');
    await expect.element(save).not.toHaveAttribute('aria-disabled');
  });

  it('holds Save of a map’s details until something was changed, and sends the name without its spaces', async () => {
    api.patchWayfindingMap.mockResolvedValue({ ...MAP, name: 'Campus yard north' });
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-edit').click();
    const dialog = screen.getByTestId('wayfinding-details-dialog');
    const save = dialog.getByTestId('wayfinding-details-submit');
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByTestId('wayfinding-details-name').fill('  Campus yard north ');
    await expect.element(save).not.toHaveAttribute('aria-disabled');
    await save.click();
    await expect.poll(() => api.patchWayfindingMap.mock.calls.length).toBe(1);
    expect(api.patchWayfindingMap).toHaveBeenCalledWith(MAP.id, { name: 'Campus yard north' });
  });
});

describe('leaving the app form: "Discard what you entered?" (Michael, 24 December 2026)', () => {
  const QUESTION = 'wayfinding-app-add-discard';
  const isOpen = (dialog: Locator) => dialog.query()?.hasAttribute('open') ?? false;

  async function openAdd() {
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-apps-add').click();
    return { screen, dialog: screen.getByTestId('wayfinding-app-add-dialog') };
  }

  it('asks before an Add form with something entered is closed, by Cancel, the close button or Escape, and keeps it on "Keep editing"', async () => {
    const { screen, dialog } = await openAdd();
    const name = dialog.getByTestId('wayfinding-app-name');
    await name.fill('Lobby map');
    const question = screen.getByTestId(QUESTION);
    const ways = [
      () => dialog.getByRole('button', { name: 'Cancel' }).click(),
      () => dialog.getByRole('button', { name: 'Close' }).click(),
      () => userEvent.type(name, '{Escape}'),
    ];
    for (const leave of ways) {
      await leave();
      await expect.element(question.getByText('Discard what you entered?')).toBeVisible();
      await shows(question, 'The Wayfinding app is not added');
      // Focus starts on the careful answer.
      await expect.element(question.getByRole('button', { name: 'Keep editing' })).toHaveFocus();
      await question.getByRole('button', { name: 'Keep editing' }).click();
      await expect.poll(() => isOpen(question)).toBe(false);
      expect(isOpen(dialog)).toBe(true);
      await expect.element(name).toHaveValue('Lobby map');
    }
  });

  it('closes the Add form and drops what was entered on "Discard", and the next opening is empty', async () => {
    const { screen, dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const question = screen.getByTestId(QUESTION);
    await question.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);
    expect(api.createWayfindingApp).not.toHaveBeenCalled();
    await screen.getByTestId('wayfinding-apps-add').click();
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('');
  });

  it('asks nothing when nothing is entered, or when what was entered was taken out again', async () => {
    const { screen, dialog } = await openAdd();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(screen.getByTestId(QUESTION))).toBe(false);

    await screen.getByTestId('wayfinding-apps-add').click();
    const name = dialog.getByTestId('wayfinding-app-name');
    await name.fill('Lobby map');
    await name.fill('');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(screen.getByTestId(QUESTION))).toBe(false);
  });

  it('asks before an Edit form with a change is closed, and nothing when nothing was changed', async () => {
    const screen = await openList('editor');
    const openEdit = async () => {
      await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
      await screen.getByRole('menuitem', { name: 'Edit' }).click();
    };
    const dialog = screen.getByTestId('wayfinding-app-edit-dialog');
    const question = screen.getByTestId('wayfinding-app-edit-discard');

    await openEdit();
    await expect.element(dialog.getByTestId('wayfinding-app-place')).toHaveValue('kiosk');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(question)).toBe(false);

    await openEdit();
    await dialog.getByTestId('wayfinding-app-name').fill('Foyer map, north');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await shows(question, 'Your changes to Foyer map are not saved');
    await question.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(api.patchWayfindingApp).not.toHaveBeenCalled();
    // The next opening shows what is stored.
    await openEdit();
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('Foyer map');
  });

  it('closes without a question once the app was added', async () => {
    api.createWayfindingApp.mockResolvedValue(wayfindingApp(40, { name: 'Lobby map' }));
    const { screen, dialog } = await openAdd();
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    await dialog.getByTestId('wayfinding-app-map').selectOptions(MAP.id);
    await expect.element(dialog.getByTestId('wayfinding-app-place')).not.toBeDisabled();
    await dialog.getByTestId('wayfinding-app-place').selectOptions('kiosk');
    await dialog.getByTestId('wayfinding-app-add-submit').click();
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(isOpen(screen.getByTestId(QUESTION))).toBe(false);
  });
});

describe('the list, as it is without a map or without a switch', () => {
  it('is not drawn while the switch is off and nothing is stored', async () => {
    serve([]);
    const screen = await openList('editor', false);
    await expect.element(screen.getByTestId('wayfinding-off')).toBeVisible();
    expect(screen.getByTestId('wayfinding-apps').query()).toBeNull();
  });

  it('says that the maps could not be loaded, with a way to try again, also while the switch is off', async () => {
    api.listWayfindingMaps.mockRejectedValue(
      new ApiRequestError({
        status: 500,
        code: 'internal_error',
        message: 'It broke.',
        fromApi: true,
      }),
    );
    const screen = await openList('editor', false);
    await expect.element(screen.getByText('The maps could not be loaded')).toBeVisible();
    // What the page showed before of this state stays: why nothing can be added, and the apps
    // stored, which can still be deleted.
    await expect.element(screen.getByTestId('wayfinding-off')).toBeVisible();
    await expect.element(appRow(screen, FOYER)).toBeVisible();
    await screen.getByRole('button', { name: `Actions for ${FOYER.name}` }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    await screen.getByRole('menuitem', { name: 'Delete' }).click();
    await screen
      .getByTestId('wayfinding-app-delete-dialog')
      .getByRole('button', { name: 'Cancel' })
      .click();
    // The maps stored may still be there: the switch being off is not all there is to say.
    api.listWayfindingMaps.mockResolvedValue([MAP, WITHDRAWN]);
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByRole('link', { name: 'Campus yard' })).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-off')).toBeVisible();
  });

  it('keeps an open Add dialog and what was typed when the maps then fail to load, and reads them again from it', async () => {
    let fail: (reason: Error) => void = () => undefined;
    api.listWayfindingMaps.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-apps-add').click();
    const dialog = screen.getByTestId('wayfinding-app-add-dialog');
    await dialog.getByTestId('wayfinding-app-name').fill('Lobby map');
    fail(new Error('down'));
    const field = dialog.getByTestId('wayfinding-app-map-field');
    await shows(field, 'The maps could not be loaded.');
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('Lobby map');
    api.listWayfindingMaps.mockResolvedValue([MAP, WITHDRAWN]);
    await field.getByRole('button', { name: 'Try again' }).click();
    const map = dialog.getByTestId('wayfinding-app-map');
    await expect.element(map).not.toBeDisabled();
    await expect.element(map).toHaveFocus();
    await expect.element(dialog.getByTestId('wayfinding-app-name')).toHaveValue('Lobby map');
  });

  it('says that an app’s map was deleted when no map of that id is left', async () => {
    const orphan = wayfindingApp(33, { name: 'Orphan map', mapId: WID(199) });
    serve([orphan]);
    const screen = await openList('editor');
    await shows(appRow(screen, orphan), 'A map that was deleted');
    await shows(appRow(screen, orphan), 'Cannot be edited until it names a published map.');
  });
});

describe('the wording where a map is withdrawn or deleted', () => {
  it('says on the withdrawal that screens keep the map until they are pushed again', async () => {
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-withdraw').click();
    const dialog = screen.getByTestId('wayfinding-withdraw-dialog');
    await shows(
      dialog,
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
    // A push of a map with nothing published is refused (`wayfinding_map_unavailable`).
    await shows(
      dialog.getByTestId('wayfinding-withdraw-screens'),
      'goes on showing it, and a push to it is refused, until a version is published again, its Wayfinding app names another published map, or the screen is given other content.',
    );
  });

  it('says on the deletion that screens keep it, and that apps of it cannot be changed', async () => {
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-delete').click();
    const dialog = screen.getByTestId('wayfinding-delete-dialog');
    await shows(dialog, 'Screens keep showing what their last push gave them');
    await shows(
      dialog.getByTestId('wayfinding-delete-screens'),
      'goes on showing it, and a push to it is refused, until the screen is given other content.',
    );
    await shows(dialog, 'cannot be changed until it names another published map');
  });
});

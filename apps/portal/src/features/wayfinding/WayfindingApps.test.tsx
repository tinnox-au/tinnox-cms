/**
 * Apps › Wayfinding, the Wayfinding apps (CMS-117, step 3.4; docs/wayfinding-plan.md sections 6.2
 * and 6.5): the list beside the maps and its dialogs, by role and with the organisation's switch
 * on and off; the plain choices for the place and the direction; the preview and its words; every
 * refusal of the API at its field; and the notice on a map's page for screens that show an older
 * version. The maps are INVENTED (wayfinding.test-support.ts): the hidden plant room of the yard
 * must never be offered, named or shown.
 */
import type { Role, WayfindingAppDto, WayfindingMapDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Locator } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { ApiRequestError } from '../../api/client.ts';
import { wayfindingApp } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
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
  api.getWayfindingMapScreens.mockResolvedValue({ current: 0, older: 0, olderScreens: [] });
}

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush,
  refreshPending: () => undefined,
};

function frame(role: Role, on: boolean, element: ReactNode, at: string) {
  return (
    <AuthenticatedProvider
      session={sessionFor(role, { features: { webPages: false, wayfinding: on, directory: true } })}
    >
      <ToastProvider>
        <PushContext value={PUSH}>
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

const openList = (role: Role, on = true) =>
  render(frame(role, on, <WayfindingMapsPage />, '/apps/wayfinding'));
const openMap = (role: Role, on = true) =>
  render(frame(role, on, <WayfindingMapPage />, `/apps/wayfinding/${MAP.id}`));

const shows = async (locator: Locator, text: string) => {
  await expect.poll(() => locator.query()?.textContent ?? '').toContain(text);
};

/** The app list's own table, so that the maps' rows are not read by mistake. */
const appRow = (screen: Awaited<ReturnType<typeof openList>>, app: WayfindingAppDto) =>
  screen.getByTestId(`wayfinding-app-row-${app.id}`);

beforeEach(() => {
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
    await shows(dialog, 'Screens that already show it keep it until their next push.');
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
    await shows(dialog, 'Foyer loop');
  });
});

describe('the notice on a map’s page: screens that show an older version', () => {
  it('says nothing while no screen shows an older version', async () => {
    const screen = await openMap('editor');
    await expect.element(screen.getByRole('heading', { level: 1, name: MAP.name })).toBeVisible();
    await expect.poll(() => api.getWayfindingMapScreens.mock.calls.length).toBeGreaterThan(0);
    expect(screen.getByTestId('wayfinding-older-screens').query()).toBeNull();
  });

  it('names one screen, says screens keep their version until the push, and links to the push', async () => {
    api.getWayfindingMapScreens.mockResolvedValue({
      current: 0,
      older: 1,
      olderScreens: [{ id: WID(7), name: 'Lobby screen' }],
    });
    const screen = await openMap('editor');
    const note = screen.getByTestId('wayfinding-older-screens');
    await shows(note, '1 screen shows an older version of this map.');
    await shows(note, 'Lobby screen');
    await shows(
      note,
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
    await expect
      .element(note.getByRole('link', { name: 'Lobby screen' }))
      .toHaveAttribute('href', `/screens/${WID(7)}`);
    await screen.getByTestId('wayfinding-older-screens-push').click();
    expect(openPush).toHaveBeenCalledWith({ only: [WID(7)] });
  });

  it('counts the screens it does not name', async () => {
    api.getWayfindingMapScreens.mockResolvedValue({
      current: 2,
      older: 8,
      olderScreens: Array.from({ length: 5 }, (_, n) => ({
        id: WID(10 + n),
        name: `Screen ${String(n + 1)}`,
      })),
    });
    const screen = await openMap('viewer');
    const note = screen.getByTestId('wayfinding-older-screens');
    await shows(note, '8 screens show an older version of this map.');
    await shows(note, 'Screen 5');
    await shows(note, 'and 3 more');
  });

  it('is shown to a Viewer, and while the switch is off', async () => {
    api.getWayfindingMapScreens.mockResolvedValue({
      current: 0,
      older: 2,
      olderScreens: [
        { id: WID(7), name: 'Lobby screen' },
        { id: WID(8), name: 'Gate screen' },
      ],
    });
    const screen = await openMap('viewer', false);
    await shows(screen.getByTestId('wayfinding-older-screens'), '2 screens show an older version');
  });
});

describe('the wording of a withdrawal, a deletion and a revocation', () => {
  it('says on the map’s page that a revoked link’s screens keep its code until the push', async () => {
    const screen = await openMap('owner');
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Revoke' }).click();
    await shows(
      screen.getByTestId('wayfinding-revoke-dialog'),
      'Screens keep showing what their last push gave them until they are pushed again.',
    );
  });
});

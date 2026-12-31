/**
 * A map's history on its page (CMS-155, step 5.3; docs/wayfinding-plan.md section 14.41): who
 * imported and published each version, what changed against the published one, and publishing an
 * earlier version again. The first publish is in WayfindingPages.test.tsx.
 */
import type { LicenceSummary, Role, WayfindingMapDto } from '@tinnox/contracts';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, type Locator } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import '../../styles/index.css';
import { expectAccessible, usePortalDocument } from '../../a11y.test-support.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { wayfindingApp } from '../../lib/mediaLibrary.test-support.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { LOCKED_LICENCE, sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { ApiRequestError } from '../../api/client.ts';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { CompareVersionDialog } from './CompareVersionDialog.tsx';
import { PublishMapDialog } from './PublishMapDialog.tsx';
import { WayfindingMapPage } from './WayfindingMapPage.tsx';
import {
  inventedMap,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
  withRoom,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  listSites: vi.fn(),
  getWayfindingMap: vi.fn(),
  getWayfindingVersionDocument: vi.fn(),
  listWayfindingVersions: vi.fn(),
  listWayfindingLinks: vi.fn(),
  publishWayfindingMap: vi.fn(),
  listWayfindingApps: vi.fn(),
  listWayfindingClosures: vi.fn(),
  getWayfindingMapScreens: vi.fn(),
  listMemberNames: vi.fn(),
}));
vi.mock('../../api/index.ts', () => ({ api }));
vi.mock('../../shell/Page.tsx', () => ({
  Page: ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

const FIRST = wayfindingVersion(1, {
  status: 'earlier',
  importedAt: '2026-12-17T01:00:00.000Z',
  importedBy: WID(1),
  publishedAt: '2026-12-17T02:00:00.000Z',
  publishedBy: WID(2),
  publishConfirmation: 'public_and_safe_1',
  publicSha256: 'cd'.repeat(32),
  publicBytes: 900,
});
// Published at another time than the first version was: the two are told apart by it.
const NOW = {
  ...FIRST,
  id: WID(202),
  status: 'published' as const,
  importedBy: WID(9),
  publishedAt: '2026-12-18T02:00:00.000Z',
};
const DRAFT = wayfindingVersion(3);
const MAP: WayfindingMapDto = wayfindingMap(1, {
  publishedVersionId: NOW.id,
  versionCount: 3,
  activeLinkCount: 1,
});

/** The first version: the published one without its kiosk, and with its gate renamed. */
function firstMap(): Record<string, unknown> {
  const map = inventedMap();
  const places = map['places'] as { features: { properties: Record<string, unknown> }[] };
  places.features[0]!.properties['name'] = 'Old gate';
  places.features.splice(1, 1);
  return map;
}

const PUSH: PushContextValue = {
  plan: null,
  planError: null,
  pendingCount: null,
  refresh: () => undefined,
  openDialog: () => undefined,
  openPush: () => undefined,
  refreshPending: () => undefined,
};

const openMap = (role: Role, on = true, licence?: LicenceSummary) =>
  render(
    <AuthenticatedProvider
      session={sessionFor(role, {
        features: {
          webPages: false,
          wayfinding: on,
          directory: true,
          manifestV8: true,
          manifestV9: false,
        },
        ...(licence === undefined ? {} : { licence }),
      })}
    >
      <ToastProvider>
        <PushContext value={PUSH}>
          <MemoryRouter initialEntries={[`/apps/wayfinding/${MAP.id}`]}>
            <Routes>
              <Route path="/apps/wayfinding/:id" element={<WayfindingMapPage />} />
            </Routes>
          </MemoryRouter>
        </PushContext>
      </ToastProvider>
    </AuthenticatedProvider>,
  );

/** A publish refused as stale, or one whose answer never came. */
const lost = (code: 'stale' | 'network_error') =>
  new ApiRequestError({
    status: code === 'stale' ? 409 : 0,
    code,
    message: 'What visitors see changed.',
    fromApi: code === 'stale',
  });

const shows = async (locator: Locator, text: string) => {
  await expect.poll(() => locator.query()?.textContent ?? '').toContain(text);
};

beforeEach(() => {
  api.listSites.mockResolvedValue([]);
  api.getWayfindingMap.mockResolvedValue(MAP);
  api.listWayfindingVersions.mockResolvedValue([DRAFT, NOW, FIRST]);
  api.listWayfindingLinks.mockResolvedValue([]);
  api.listWayfindingApps.mockResolvedValue([]);
  api.listWayfindingClosures.mockResolvedValue({ items: [], startRefs: [] });
  api.getWayfindingMapScreens.mockResolvedValue({
    current: 0,
    older: 0,
    olderScreens: [],
    screens: [],
  });
  api.listMemberNames.mockResolvedValue([
    { id: WID(1), displayName: 'Dana Lee', removed: false, renamedAt: null },
    { id: WID(2), displayName: null, removed: true, renamedAt: null },
  ]);
  api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
    Promise.resolve(version === FIRST.id ? firstMap() : inventedMap()),
  );
});
afterEach(async () => {
  // First: the closures card still on the page reads its list again, from a mock with no answer.
  await cleanup();
  vi.resetAllMocks();
});

type Screen = Awaited<ReturnType<typeof openMap>>;
const row = (screen: Screen, id: string) => screen.getByTestId(`wayfinding-version-${id}`);

async function openMenu(screen: Screen, id: string): Promise<void> {
  await row(screen, id).getByTestId('wayfinding-version-menu').click();
}

describe('the list of versions', () => {
  it('says who imported and who last published each version, and leaves out a person it cannot name', async () => {
    const screen = await openMap('viewer');
    await shows(row(screen, FIRST.id), 'by Dana Lee');
    // A member TINNOX has not named yet, by their reference.
    await shows(row(screen, FIRST.id), 'by Unnamed person 00000002');
    await shows(row(screen, NOW.id), 'by Unnamed person 00000002');
    expect(row(screen, NOW.id).element().textContent).not.toContain('Dana');
    // A Viewer may not read a document, so nothing of a version is offered to them.
    expect(screen.getByTestId('wayfinding-version-menu').query()).toBeNull();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
  });

  it('shows the dates alone when the names cannot be read', async () => {
    api.listMemberNames.mockRejectedValue(new Error('offline'));
    const screen = await openMap('viewer');
    await expect.element(row(screen, FIRST.id)).toBeVisible();
    expect(row(screen, FIRST.id).element().textContent).not.toContain(' by ');
  });

  it('offers “Publish again” to an Admin on an earlier version, and not to an Editor', async () => {
    const editor = await openMap('editor');
    await expect.element(row(editor, FIRST.id)).toBeVisible();
    expect(editor.getByTestId('wayfinding-version-publish-again').query()).toBeNull();
    await editor.unmount();
    const admin = await openMap('admin');
    await expect
      .element(row(admin, FIRST.id).getByTestId('wayfinding-version-publish-again'))
      .toHaveTextContent('Publish again');
    expect(admin.getByTestId('wayfinding-version-publish-again').elements()).toHaveLength(1);
  });
});

describe('what changed', () => {
  it('counts what a version has that the published one has not, and names nothing of the map', async () => {
    const screen = await openMap('editor');
    await openMenu(screen, FIRST.id);
    await screen.getByRole('menuitem', { name: 'What changed' }).click();
    const dialog = screen.getByTestId('wayfinding-compare-dialog');
    await shows(dialog.getByTestId('wayfinding-compare-lines'), 'Places');
    await shows(dialog.getByTestId('wayfinding-compare-lines'), '1 removed, 1 renamed');
    await expect.element(dialog).not.toMatchTextContent(/gate|kiosk|plant/i);
  });

  it('says so when the two are the same map', async () => {
    const screen = await openMap('editor');
    await openMenu(screen, DRAFT.id);
    await screen.getByRole('menuitem', { name: 'What changed' }).click();
    await shows(
      screen.getByTestId('wayfinding-compare-dialog'),
      'This version and the published one hold the same map.',
    );
  });

  it('is not offered for the published version, or while nothing is published', async () => {
    const screen = await openMap('editor');
    await openMenu(screen, NOW.id);
    expect(screen.getByRole('menuitem', { name: 'What changed' }).query()).toBeNull();
    await screen.unmount();
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    api.listWayfindingVersions.mockResolvedValue([{ ...NOW, status: 'earlier' }, FIRST]);
    const withdrawn = await openMap('editor');
    await openMenu(withdrawn, FIRST.id);
    expect(withdrawn.getByRole('menuitem', { name: 'What changed' }).query()).toBeNull();
  });
});

describe('taking a version away', () => {
  it.each([
    ['wayfinding is switched off', false, undefined],
    ['the organisation is read-only', true, LOCKED_LICENCE],
  ] as const)('still compares and downloads while %s, and publishes nothing', async (...given) => {
    const [, on, licence] = given;
    const screen = await openMap('owner', on, licence);
    await expect.element(row(screen, FIRST.id)).toBeVisible();
    expect(screen.getByTestId('wayfinding-version-publish-again').query()).toBeNull();
    await openMenu(screen, FIRST.id);
    await expect.element(screen.getByRole('menuitem', { name: 'What changed' })).toBeVisible();
    await screen.getByRole('menuitem', { name: 'Download map' }).click();
    await expect.element(screen.getByTestId('wayfinding-export-dialog')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-export-submit')).toBeEnabled();
  });
});

describe('publishing an earlier version again', () => {
  const openAgain = async (screen: Screen) => {
    await row(screen, FIRST.id).getByTestId('wayfinding-version-publish-again').click();
    return screen.getByTestId('wayfinding-publish-dialog');
  };

  it('goes through the publish dialog and its confirmation, and says it is again', async () => {
    api.publishWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: FIRST.id });
    const screen = await openMap('owner');
    const dialog = await openAgain(screen);
    await shows(dialog, `Publish an earlier version of ${MAP.name}?`);
    await shows(dialog.getByTestId('wayfinding-publish-places'), 'Old gate');
    await dialog.getByTestId('wayfinding-publish-confirm').click();
    await dialog.getByTestId('wayfinding-publish-submit').click();
    expect(api.publishWayfindingMap).toHaveBeenCalledWith(MAP.id, {
      versionId: FIRST.id,
      replacesVersionId: NOW.id,
      confirmation: 'public_and_safe_1',
      again: { publishedAt: FIRST.publishedAt },
      confirms: {
        compared: { versionId: NOW.id, publishedAt: NOW.publishedAt },
        walks: [],
        walksWithoutRef: 0,
        connectors: [],
        emergency: [],
        closedOff: [],
      },
    });
  });

  it('is compared with the version published last while the map is withdrawn', async () => {
    const withdrawn = { ...NOW, status: 'earlier' as const };
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    // In either order of the list.
    for (const versions of [
      [withdrawn, FIRST],
      [FIRST, withdrawn],
    ]) {
      api.listWayfindingVersions.mockResolvedValue(versions);
      api.publishWayfindingMap.mockReset().mockResolvedValue(MAP);
      const screen = await openMap('owner');
      await screen.getByTestId('wayfinding-version-publish-again').first().click();
      const dialog = screen.getByTestId('wayfinding-publish-dialog');
      await dialog.getByTestId('wayfinding-publish-walked').click();
      await dialog.getByTestId('wayfinding-publish-confirm').click();
      await dialog.getByTestId('wayfinding-publish-submit').click();
      expect(api.publishWayfindingMap.mock.calls[0]?.[1]).toMatchObject({
        replacesVersionId: null,
        confirms: { compared: { versionId: NOW.id, publishedAt: NOW.publishedAt } },
      });
      await screen.unmount();
    }
  });

  it('says first what it means for links, Wayfinding apps, shared places and screens', async () => {
    api.listWayfindingLinks.mockResolvedValue([
      wayfindingLink(1, { label: 'Kiosk sign', startRef: 'kiosk' }),
      wayfindingLink(2, { label: 'Gate sign', startRef: 'front-gate' }),
    ]);
    api.listWayfindingApps.mockResolvedValue([
      wayfindingApp(1, { name: 'Kiosk screen', mapId: MAP.id, hereRef: 'kiosk' }),
      wayfindingApp(2, { name: 'Gate screen', mapId: MAP.id, hereRef: 'front-gate' }),
    ]);
    const screen = await openMap('owner');
    const effects = (await openAgain(screen)).getByTestId('wayfinding-publish-effects');
    await shows(effects.getByTestId('wayfinding-publish-effect-links'), 'Kiosk sign');
    await shows(effects.getByTestId('wayfinding-publish-effect-apps'), 'Kiosk screen');
    await shows(effects.getByTestId('wayfinding-publish-effect-places'), 'Visitor kiosk');
    await shows(effects, screensKeepNote(false));
    await expect.element(effects).not.toMatchTextContent(/Gate s/);
  });

  it('compares with what visitors see now once, for the new places and for the lost ones', async () => {
    // The page's own read of the published version fails; the dialog reads it again.
    let reads = 0;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) => {
      if (version === FIRST.id) return Promise.resolve(firstMap());
      reads += 1;
      return reads === 1 ? Promise.reject(new Error('offline')) : Promise.resolve(inventedMap());
    });
    const screen = await openMap('owner');
    await expect.poll(() => reads).toBe(1);
    const dialog = await openAgain(screen);
    await shows(dialog, 'No place becomes public that visitors do not see now');
    await shows(dialog.getByTestId('wayfinding-publish-relabelled'), 'Old gate');
    await shows(dialog.getByTestId('wayfinding-publish-effect-places'), 'Visitor kiosk');
    await expect.element(dialog).not.toMatchTextContent(/are not read/);
  });

  it('takes no confirmation before the apps are read, and says that it is reading them', async () => {
    let answer: (apps: unknown) => void = () => undefined;
    api.listWayfindingApps.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const screen = await openMap('owner');
    const dialog = await openAgain(screen);
    const effects = dialog.getByTestId('wayfinding-publish-effects');
    await shows(effects, 'Reading which Wayfinding apps stand on this map…');
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
    answer([wayfindingApp(1, { name: 'Kiosk screen', mapId: MAP.id, hereRef: 'kiosk' })]);
    await shows(effects.getByTestId('wayfinding-publish-effect-apps'), 'Kiosk screen');
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    await expect.element(effects).not.toMatchTextContent(/Reading which/);
  });

  it('reads the apps again each time it is opened', async () => {
    const screen = await openMap('owner');
    const dialog = await openAgain(screen);
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    api.listWayfindingApps.mockResolvedValue([
      wayfindingApp(1, { name: 'New screen', mapId: MAP.id, hereRef: 'kiosk' }),
    ]);
    await openAgain(screen);
    await shows(dialog.getByTestId('wayfinding-publish-effect-apps'), 'New screen');
  });

  it('says that it does not know when the apps cannot be read, and lets the member decide', async () => {
    api.listWayfindingApps.mockRejectedValue(new Error('offline'));
    const screen = await openMap('owner');
    const dialog = await openAgain(screen);
    await shows(
      dialog.getByTestId('wayfinding-publish-effects'),
      'The Wayfinding apps of this map could not be read',
    );
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
  });

  it('reads again what visitors see now, on “Try again” and at the next opening', async () => {
    const down = (version: string) =>
      version === NOW.id
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(version === FIRST.id ? firstMap() : inventedMap());
    const up = (version: string) =>
      Promise.resolve(version === FIRST.id ? firstMap() : inventedMap());
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) => down(id));
    const screen = await openMap('owner');
    const dialog = await openAgain(screen);
    await shows(dialog, 'What visitors see now could not be read');
    await shows(dialog, 'nor which rooms keep the old name of a place');
    await dialog.getByTestId('wayfinding-publish-confirm').click();
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeChecked();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) => up(id));
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await shows(dialog.getByTestId('wayfinding-publish-effect-places'), 'Visitor kiosk');
    // What was confirmed was another sight of it.
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).not.toBeChecked();

    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) => down(id));
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await openAgain(screen);
    await shows(dialog, 'What visitors see now could not be read');
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) => up(id));
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await openAgain(screen);
    await shows(dialog.getByTestId('wayfinding-publish-effect-places'), 'Visitor kiosk');
  });

  it('reads again the version to publish when that read failed', async () => {
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === FIRST.id ? Promise.reject(new Error('offline')) : Promise.resolve(inventedMap()),
    );
    const dialog = await openAgain(await openMap('owner'));
    await shows(dialog, 'What visitors will see could not be read');
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === FIRST.id ? firstMap() : inventedMap()),
    );
    await dialog.getByRole('button', { name: 'Try again' }).click();
    await shows(dialog.getByTestId('wayfinding-publish-places'), 'Old gate');
  });

  it('says that it is reading what visitors see now, not that it could not', async () => {
    let answer: (map: unknown) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === FIRST.id
        ? Promise.resolve(firstMap())
        : new Promise((resolve) => {
            answer = resolve;
          }),
    );
    const dialog = await openAgain(await openMap('owner'));
    const effects = dialog.getByTestId('wayfinding-publish-effects');
    await shows(effects, 'Reading what visitors see now…');
    await expect.element(effects).not.toMatchTextContent(/are not read/);
    answer(inventedMap());
    await shows(effects, 'Visitor kiosk');
    await expect.element(effects).not.toMatchTextContent(/Reading what/);
  });

  it('holds what it replaces as it was at its opening, so a colleague’s publish meanwhile answers stale', async () => {
    const onStale = vi.fn();
    const dialogOf = (publishedVersionId: string) => (
      <AuthenticatedProvider session={sessionFor('owner')}>
        <ToastProvider>
          <PublishMapDialog
            map={{ ...MAP, publishedVersionId }}
            nowPublishedAt={NOW.publishedAt}
            lastSeen={{ versionId: NOW.id, publishedAt: NOW.publishedAt }}
            target={TARGET}
            links={[]}
            zone="Australia/Sydney"
            onClose={() => undefined}
            onPublished={() => undefined}
            onStale={onStale}
            onReread={() => undefined}
          />
        </ToastProvider>
      </AuthenticatedProvider>
    );
    const TARGET = { version: DRAFT, checked: null };
    api.publishWayfindingMap.mockRejectedValue(lost('stale'));
    const screen = await render(dialogOf(NOW.id));
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    await expect.element(confirm).toBeEnabled();
    await confirm.click();
    // The page reads the map again: a colleague has published the first version.
    await screen.rerender(dialogOf(FIRST.id));
    await expect.element(confirm).toBeChecked();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalledWith(
      MAP.id,
      FIRST.id,
      expect.anything(),
    );
    await screen.getByTestId('wayfinding-publish-submit').click();
    // What the member compared with, so the server refuses and the page says what changed (D24).
    expect(api.publishWayfindingMap).toHaveBeenCalledWith(
      MAP.id,
      expect.objectContaining({ versionId: DRAFT.id, replacesVersionId: NOW.id }),
    );
    await expect.poll(() => onStale.mock.calls.length).toBe(1);
  });

  describe('a publish whose answer was lost', () => {
    const PUBLISHED_AT = '2026-12-24T03:00:00.000Z';
    /** What the page reads next: the version `id` published just now, or nothing changed. */
    const thenReads = (id: string | null) => {
      if (id === null) return;
      api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: id });
      api.listWayfindingVersions.mockResolvedValue(
        [DRAFT, NOW, FIRST].map((one) =>
          one.id === id
            ? { ...FIRST, id, status: 'published', publishedAt: PUBLISHED_AT }
            : one.id === NOW.id
              ? { ...one, status: 'earlier' }
              : one,
        ),
      );
    };
    const publishLost = async (screen: Screen, button: string, version: string | null) => {
      api.publishWayfindingMap.mockRejectedValue(lost('network_error'));
      await screen.getByTestId(button).click();
      const dialog = screen.getByTestId('wayfinding-publish-dialog');
      await dialog.getByTestId('wayfinding-publish-confirm').click();
      thenReads(version);
      await dialog.getByTestId('wayfinding-publish-submit').click();
      return dialog;
    };
    const SAID = `${MAP.name}: this version is published`;

    it.each([
      ['a first publish', 'wayfinding-version-publish', DRAFT.id],
      ['an earlier version again', 'wayfinding-version-publish-again', FIRST.id],
    ])(
      'closes with true words when the map read again shows it: %s',
      async (_, button, version) => {
        const screen = await openMap('owner');
        const dialog = await publishLost(screen, button, version);
        await expect
          .poll(() => document.querySelector('[aria-label="Notifications"]')?.textContent ?? '')
          .toBe(
            `${SAID}The answer was lost, so the map was read again: visitors see this version now.`,
          );
        await expect.element(dialog).not.toBeVisible();
        expect(api.publishWayfindingMap).toHaveBeenCalledTimes(1);
      },
    );

    it('stays open, and says it could not be confirmed, when the map read again does not show it', async () => {
      const screen = await openMap('owner');
      const dialog = await publishLost(screen, 'wayfinding-version-publish-again', null);
      await shows(dialog, 'The publish could not be confirmed');
      await expect.poll(() => api.getWayfindingMap.mock.calls.length).toBeGreaterThan(1);
      await expect.element(dialog).toBeVisible();
      expect(document.querySelector('[aria-label="Notifications"]')?.textContent).toBe('');
    });

    it('stays open when the map read again shows another version published meanwhile', async () => {
      const screen = await openMap('owner');
      // The first version was asked for; a colleague's publish of the draft is what is read.
      const dialog = await publishLost(screen, 'wayfinding-version-publish-again', DRAFT.id);
      await shows(dialog, 'The publish could not be confirmed');
      await expect.poll(() => api.getWayfindingMap.mock.calls.length).toBeGreaterThan(1);
      await expect.element(dialog).toBeVisible();
      expect(document.querySelector('[aria-label="Notifications"]')?.textContent).toBe('');
    });

    it('does not take the publish it was opened on for its own: the same version at the same time', async () => {
      const onClose = vi.fn();
      const dialogOf = (nowPublishedAt: string | null) => (
        <AuthenticatedProvider session={sessionFor('owner')}>
          <ToastProvider>
            <PublishMapDialog
              map={{ ...MAP, publishedVersionId: FIRST.id }}
              nowPublishedAt={nowPublishedAt}
              lastSeen={null}
              target={TARGET}
              links={[]}
              zone="Australia/Sydney"
              onClose={onClose}
              onPublished={() => undefined}
              onStale={() => undefined}
              onReread={() => undefined}
            />
          </ToastProvider>
        </AuthenticatedProvider>
      );
      const TARGET = { version: FIRST, checked: null };
      api.publishWayfindingMap.mockRejectedValue(lost('network_error'));
      // The page shows this version as published already, when the member saw it published.
      const screen = await render(dialogOf(FIRST.publishedAt));
      const confirm = screen.getByTestId('wayfinding-publish-confirm');
      await expect.element(confirm).toBeEnabled();
      await confirm.click();
      await screen.getByTestId('wayfinding-publish-submit').click();
      await shows(
        screen.getByTestId('wayfinding-publish-dialog'),
        'The publish could not be confirmed',
      );
      expect(onClose).not.toHaveBeenCalled();
      // Read again, it is published at another time: that publish is the one asked for.
      await screen.rerender(dialogOf(PUBLISHED_AT));
      await expect.poll(() => onClose.mock.calls.length).toBe(1);
    });
  });

  it('names every room that does not follow its place: none is left for a count', async () => {
    const vacant = withRoom(inventedMap(), 'Vacant');
    const places = vacant['places'] as { features: { properties: Record<string, unknown> }[] };
    const rooms = vacant['areas'] as { features: { properties: Record<string, unknown> }[] };
    Object.assign(places.features[1]!.properties, { name: 'Vacant', audience: 'hidden' });
    for (let n = 1; n <= 11; n += 1) {
      const room = structuredClone(rooms.features[0]!);
      Object.assign(room.properties, { ref: `room-${String(n)}` });
      rooms.features.push(room);
    }
    api.getWayfindingVersionDocument.mockResolvedValue(vacant);
    const dialog = await openAgain(await openMap('owner'));
    const list = dialog.getByTestId('wayfinding-publish-rooms');
    await shows(list, 'The room “Vacant” stays on the visitors’ map');
    expect(list.element().querySelectorAll('li')).toHaveLength(12);
    expect(list.element().textContent).not.toContain('more.');
  });

  it('names ten of the places a version lacks, and counts the rest', async () => {
    const many = inventedMap();
    const places = many['places'] as { features: { properties: Record<string, unknown> }[] };
    const [gate] = places.features;
    for (let n = 1; n <= 12; n += 1) {
      const copy = structuredClone(gate!);
      Object.assign(copy.properties, { ref: `extra-${String(n)}`, name: `Extra ${String(n)}` });
      places.features.push(copy);
    }
    api.getWayfindingVersionDocument.mockImplementation((_map: string, version: string) =>
      Promise.resolve(version === FIRST.id ? firstMap() : many),
    );
    const screen = await openMap('owner');
    const lost = (await openAgain(screen)).getByTestId('wayfinding-publish-effect-places');
    // The kiosk and the twelve.
    await shows(lost, 'and 3 more');
    expect(lost.element().querySelectorAll('li')).toHaveLength(10);
  });

  describe('an emergency place that visitors see now (CMS-262)', () => {
    type Place = { geometry: { coordinates: number[] }; properties: Record<string, unknown> };
    /** The published yard with its kiosk a defibrillator and twelve shops; the version as edited. */
    const serveYards = (edit: (places: Place[]) => Place[]) => {
      const yard = () => {
        const map = inventedMap() as unknown as { places: { features: Place[] } };
        const [gate, kiosk] = map.places.features;
        Object.assign(kiosk!.properties, { kind: 'aed', name: 'Wall unit' });
        for (let n = 1; n <= 12; n += 1) {
          const copy = structuredClone(gate!);
          Object.assign(copy.properties, {
            ref: `shop-${String(n)}`,
            name: `Aisle ${String(n).padStart(2, '0')}`,
            kind: 'shop',
          });
          map.places.features.push(copy);
        }
        return map;
      };
      const version = yard();
      version.places.features = edit(version.places.features);
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        Promise.resolve(id === FIRST.id ? version : yard()),
      );
    };
    const isUnit = ({ properties }: Place) => properties['ref'] === 'kiosk';
    const LOST = 'wayfinding-publish-emergency-lost';
    beforeEach(usePortalDocument);

    it.each([
      ['removed', (places: Place[]) => places.filter((place) => !isUnit(place))],
      [
        'hidden',
        (places: Place[]) => {
          Object.assign(places.find(isUnit)!.properties, { audience: 'hidden', kind: 'room' });
          return places;
        },
      ],
    ])('is named first with its kind when it is %s, and never counted', async (_how, edit) => {
      serveYards((places) =>
        edit(places).filter(({ properties }) => !String(properties['ref']).startsWith('shop')),
      );
      const dialog = await openAgain(await openMap('owner'));
      await shows(
        dialog.getByTestId(LOST),
        'Wall unit (Ground), Defibrillator (AED): visitors will not see it',
      );
      expect(dialog.getByTestId(LOST).element().closest('.tx-banner--warn')).not.toBeNull();
      const places = dialog.getByTestId('wayfinding-publish-effect-places');
      const rows = [...places.element().querySelectorAll('li')].map((li) => li.textContent);
      expect(rows).toHaveLength(11);
      expect(rows[0]).toBe('Wall unit (Ground), Defibrillator (AED)');
      await shows(places, 'and 2 more');
      // Said before everything else that the publish changes.
      const [first, other] = [
        dialog.getByTestId(LOST).element(),
        dialog.getByText('No place becomes public that visitors do not see now').element(),
      ];
      expect(first.compareDocumentPosition(other)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      await expectAccessible('publish dialog, an emergency place lost', { dialogOpen: true });
    });

    it('is named under the name visitors see now when it gets another use', async () => {
      serveYards((places) => {
        Object.assign(places.find(isUnit)!.properties, { kind: 'room', name: 'Store' });
        return places;
      });
      const dialog = await openAgain(await openMap('owner'));
      await shows(
        dialog.getByTestId(LOST),
        'Wall unit (Ground), Defibrillator (AED): visitors will see it as Room',
      );
      expect(dialog.getByTestId('wayfinding-publish-effect-places').query()).toBeNull();
    });

    it('is told apart from another of its name', async () => {
      const yard = (units: readonly string[]) => {
        const map = inventedMap() as unknown as { places: { features: Place[] } };
        const kiosk = map.places.features.find(isUnit)!;
        for (const ref of units) {
          const copy = structuredClone(kiosk);
          Object.assign(copy.properties, { ref, kind: 'aed', name: 'Wall unit' });
          map.places.features.push(copy);
        }
        return map;
      };
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        Promise.resolve(id === FIRST.id ? yard(['aed-east']) : yard(['aed-east', 'aed-west'])),
      );
      const dialog = await openAgain(await openMap('owner'));
      await shows(dialog.getByTestId(LOST), 'Wall unit (Ground), aed-west, Defibrillator (AED)');
      expect(dialog.getByTestId(LOST).element().textContent).not.toContain('aed-east');
      await shows(dialog.getByTestId('wayfinding-publish-effect-places'), 'aed-west');
    });

    it('is told apart from a new one of its name', async () => {
      serveYards((places) => {
        Object.assign(places.find(isUnit)!.properties, { ref: 'unit-new' });
        return places;
      });
      const dialog = await openAgain(await openMap('owner'));
      await shows(dialog.getByTestId(LOST), 'Wall unit (Ground), kiosk, Defibrillator (AED)');
    });

    it('is said not to be told when what visitors see now cannot be read', async () => {
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        id === FIRST.id
          ? Promise.resolve(firstMap())
          : Promise.reject(new Error('the read of what visitors see now failed')),
      );
      const dialog = await openAgain(await openMap('owner'));
      await shows(
        dialog.getByTestId('wayfinding-publish-effects'),
        'nor which emergency places go or get another use',
      );
    });

    it('wraps a long name with no space, so that its kind is seen', async () => {
      const { innerWidth, innerHeight } = window;
      await page.viewport(320, innerHeight);
      const yard = (lacks: boolean) => {
        const map = inventedMap() as unknown as { places: { features: Place[] } };
        const unit = map.places.features.find(isUnit)!;
        Object.assign(unit.properties, { kind: 'aed', name: 'W'.repeat(120) });
        if (lacks) map.places.features = map.places.features.filter((place) => place !== unit);
        return map;
      };
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        Promise.resolve(yard(id === FIRST.id)),
      );
      const dialog = await openAgain(await openMap('owner'));
      const row = dialog.getByTestId('wayfinding-publish-effect-places').getByRole('listitem');
      await shows(row, 'Defibrillator (AED)');
      expect(row.element().getBoundingClientRect().right).toBeLessThan(320);
      await page.viewport(innerWidth, innerHeight);
    });

    it('is not named while it stays one', async () => {
      serveYards((places) => {
        Object.assign(places.find(isUnit)!.properties, { name: 'Foyer unit' });
        return places;
      });
      const dialog = await openAgain(await openMap('owner'));
      await shows(dialog.getByTestId('wayfinding-publish-relabelled'), 'Foyer unit');
      expect(dialog.getByTestId(LOST).query()).toBeNull();
    });
  });

  it('never confirms a version on what another version shows', async () => {
    const screen = await openMap('owner');
    // The draft's preview is read and shown, and the dialog closed.
    await row(screen, DRAFT.id).getByTestId('wayfinding-version-publish').click();
    const dialog = screen.getByTestId('wayfinding-publish-dialog');
    await shows(dialog.getByTestId('wayfinding-publish-places'), 'Visitor kiosk');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    // The earlier version's document is still on its way, then cannot be read.
    let fail: (reason: Error) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === FIRST.id
        ? new Promise((_resolve, reject) => {
            fail = reject;
          })
        : Promise.resolve(inventedMap()),
    );
    await openAgain(screen);
    await shows(dialog, 'Reading what visitors will see…');
    expect(dialog.getByTestId('wayfinding-publish-places').query()).toBeNull();
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
    fail(new Error('offline'));
    await shows(dialog, 'What visitors will see could not be read');
    expect(dialog.getByTestId('wayfinding-publish-places').query()).toBeNull();
    await expect.element(dialog.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
  });
});

describe('"What changed" once nothing is published any more', () => {
  it('tells the page that it closed, so it does not open by itself when a version is published again', async () => {
    api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
    const onClose = vi.fn();
    const dialogOf = (published: typeof NOW | null) => (
      <CompareVersionDialog version={DRAFT} published={published} onClose={onClose} />
    );
    const screen = await render(dialogOf(NOW));
    await expect.element(screen.getByTestId('wayfinding-compare-dialog')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    // The map was withdrawn in another tab, and the page has read it again.
    await screen.rerender(dialogOf(null));
    await expect.poll(() => onClose.mock.calls.length).toBeGreaterThan(0);
  });
});

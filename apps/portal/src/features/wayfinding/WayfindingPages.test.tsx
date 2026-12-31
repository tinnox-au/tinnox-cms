/**
 * Apps › Wayfinding (CMS-116, step 2.4; docs/wayfinding-plan.md section 6.2): the list of maps and
 * a map's page, by role and with the organisation's switch on and off, and the journeys of the
 * page: import with the browser's check, publish with the preview and the confirmation of W4,
 * a refused publish, links with their code and print sheet, revoke and delete.
 */
import type {
  Role,
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingPlaceEdit,
  WayfindingVersionDto,
} from '@tinnox/contracts';
import { applyWayfindingPlaceEdits } from '@tinnox/domain';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { expectAccessible, usePortalDocument } from '../../a11y.test-support.ts';
import { ApiRequestError } from '../../api/client.ts';
import {
  checkForEditing,
  NOT_A_WHOLE_MAP,
  PUBLISH_CONFIRMATION_SENTENCE,
  READ_FAILED_MESSAGE,
  SEVERAL_FILES,
  WAYFINDING_OFF,
} from '../../lib/wayfinding.ts';
import { AuthenticatedProvider } from '../../session/AuthenticatedSession.tsx';
import { PushContext, type PushContextValue } from '../push/PushContext.tsx';
import { sessionFor } from '../../session/session.test-support.tsx';
import { ToastProvider } from '../../ui/index.ts';
import { WayfindingMapPage } from './WayfindingMapPage.tsx';
import { WayfindingMapsPage } from './WayfindingMapsPage.tsx';
import { WayfindingWayIn } from './WayfindingWayIn.tsx';
import {
  inventedFormat1,
  inventedHall,
  inventedMap,
  LINK_TOKEN,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
  withRoom,
} from './wayfinding.test-support.ts';

const api = vi.hoisted(() => ({
  listSites: vi.fn(),
  listWayfindingMaps: vi.fn(),
  getWayfindingMap: vi.fn(),
  getWayfindingVersionDocument: vi.fn(),
  listWayfindingVersions: vi.fn(),
  listWayfindingLinks: vi.fn(),
  getWayfindingLinkOpens: vi.fn(),
  getWayfindingLinkOpensExport: vi.fn(),
  createWayfindingMap: vi.fn(),
  patchWayfindingMap: vi.fn(),
  deleteWayfindingMap: vi.fn(),
  importWayfindingVersion: vi.fn(),
  publishWayfindingMap: vi.fn(),
  withdrawWayfindingMap: vi.fn(),
  createWayfindingLink: vi.fn(),
  revokeWayfindingLink: vi.fn(),
  listWayfindingApps: vi.fn(),
  getWayfindingMapScreens: vi.fn(),
  listWayfindingClosures: vi.fn(),
}));
const openPush = vi.hoisted(() => vi.fn<PushContextValue['openPush']>());
vi.mock('../../api/index.ts', () => ({ api }));
const saveCsv = vi.hoisted(() => vi.fn());
vi.mock('../reports/saveCsv.ts', () => ({ saveCsv }));
// The page frame needs the whole shell (SessionContext, push); the test reads the page body.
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
  importedAt: '2026-12-18T01:00:00.000Z',
  publishedAt: '2026-12-18T02:00:00.000Z',
  publishedBy: WID(1),
  publishConfirmation: 'public_and_safe_1',
  publicSha256: 'cd'.repeat(32),
  publicBytes: 900,
});
const DRAFT = wayfindingVersion(2, { importedAt: '2026-12-19T03:00:00.000Z' });
/** What a publish that asks nothing by name confirms. */
const NOTHING_NEW = {
  compared: { versionId: PUBLISHED.id, publishedAt: PUBLISHED.publishedAt },
  walks: [],
  walksWithoutRef: 0,
  connectors: [],
  emergency: [],
  closedOff: [],
};
const MAP: WayfindingMapDto = wayfindingMap(1, {
  publishedVersionId: PUBLISHED.id,
  versionCount: 2,
  activeLinkCount: 1,
});
const SIGN = wayfindingLink(1, { label: 'Main entrance sign', opensLast30Days: 42 });
const OLD = wayfindingLink(2, {
  label: 'Old gate sign',
  revokedAt: '2026-12-19T04:00:00.000Z',
  revokedBy: WID(1),
});

function serve(
  map: WayfindingMapDto = MAP,
  versions = [DRAFT, PUBLISHED],
  links: WayfindingLinkDto[] = [SIGN, OLD],
) {
  api.listSites.mockResolvedValue([]);
  api.listWayfindingMaps.mockResolvedValue([map, wayfindingMap(2)]);
  api.getWayfindingMap.mockResolvedValue(map);
  api.getWayfindingVersionDocument.mockResolvedValue(inventedMap());
  api.listWayfindingVersions.mockResolvedValue(versions);
  api.listWayfindingLinks.mockResolvedValue(links);
  api.listWayfindingClosures.mockResolvedValue({ items: [], startRefs: [] });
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

const mapFile = (value: unknown, name = 'yard.json') =>
  new File([JSON.stringify(value)], name, { type: 'application/json' });

/**
 * Waits until `locator` shows `text` somewhere in its text: toHaveTextContent compares the whole
 * text here.
 */
const shows = async (locator: Locator, text: string) => {
  await expect.poll(() => locator.query()?.textContent ?? '').toContain(text);
};

beforeEach(() => {
  api.listWayfindingApps.mockResolvedValue([]);
  api.getWayfindingMapScreens.mockResolvedValue({
    current: 0,
    older: 0,
    olderScreens: [],
    screens: [],
  });
});
afterEach(async () => {
  // First: the closures card still on the page reads its list again, from a mock with no answer.
  await cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('the way in from Apps (W9, W16)', () => {
  it('is shown only while the organisation’s wayfinding is switched on', async () => {
    const screen = await render(frame('viewer', true, <WayfindingWayIn />, '/apps/wayfinding'));
    await expect
      .element(screen.getByTestId('apps-wayfinding'))
      .toHaveAttribute('href', '/apps/wayfinding');
    await screen.rerender(frame('owner', false, <WayfindingWayIn />, '/apps/wayfinding'));
    await expect.element(screen.getByTestId('apps-wayfinding')).not.toBeInTheDocument();
  });
});

describe('the list of maps', () => {
  it('shows every member the maps, and an Editor Create and Delete', async () => {
    serve();
    const screen = await openList('editor');
    await expect.element(screen.getByText('Map 2')).toBeVisible();
    await expect
      .element(screen.getByTestId(`wayfinding-row-${MAP.id}`).getByText('Published'))
      .toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-create')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-row-menu').first()).toBeVisible();
  });

  it('gives a Viewer no control, and an empty list words that fit them', async () => {
    serve();
    const screen = await openList('viewer');
    await expect.element(screen.getByText('Map 2')).toBeVisible();
    expect(screen.getByTestId('wayfinding-create').query()).toBeNull();
    expect(screen.getByTestId('wayfinding-row-menu').query()).toBeNull();
    api.listWayfindingMaps.mockResolvedValue([]);
    const empty = await openList('viewer');
    await shows(
      empty.getByTestId('wayfinding-empty'),
      'An editor creates maps and imports their files.',
    );
  });

  it('with the switch off says so, offers no create, and still lets a map be deleted', async () => {
    serve();
    const screen = await openList('editor', false);
    await expect.element(screen.getByTestId('wayfinding-off')).toHaveTextContent(WAYFINDING_OFF);
    expect(screen.getByTestId('wayfinding-create').query()).toBeNull();
    await screen.getByRole('button', { name: `Actions for ${MAP.name}` }).click();
    await expect.element(screen.getByRole('menuitem', { name: 'Delete for good' })).toBeVisible();
  });

  it('is accessible switched off with nothing stored', async () => {
    usePortalDocument();
    api.listWayfindingMaps.mockResolvedValue([]);
    api.listSites.mockResolvedValue([]);
    const screen = await openList('owner', false);
    await expect.element(screen.getByTestId('wayfinding-off')).toBeVisible();
    await expectAccessible('page wayfinding maps, switched off (light)');
  });

  it('creates a map and opens its page', async () => {
    serve();
    api.createWayfindingMap.mockResolvedValue(wayfindingMap(9, { name: 'North campus' }));
    const screen = await openList('editor');
    await screen.getByTestId('wayfinding-create').click();
    const dialog = screen.getByTestId('wayfinding-create-dialog');
    await dialog.getByTestId('wayfinding-create-submit').click();
    // The form's own check, before anything is sent.
    await expect.element(dialog.getByText('Enter a name.')).toBeVisible();
    expect(api.createWayfindingMap).not.toHaveBeenCalled();
    await dialog.getByTestId('wayfinding-create-name').fill('North campus');
    await dialog.getByTestId('wayfinding-create-title').fill('North campus map');
    await dialog.getByTestId('wayfinding-create-submit').click();
    expect(api.createWayfindingMap).toHaveBeenCalledWith({
      name: 'North campus',
      publicTitle: 'North campus map',
      siteId: null,
    });
  });
});

describe('a map’s page by role (W4: only Admin and Owner publish)', () => {
  it('offers an Owner every action, and the public title in the details', async () => {
    serve();
    const screen = await openMap('owner');
    await expect.element(screen.getByRole('heading', { level: 1, name: MAP.name })).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-version-publish')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-version-withdraw')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-import')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-make-link')).toBeVisible();
    await screen.getByTestId('wayfinding-edit').click();
    await expect
      .element(screen.getByTestId('wayfinding-details-title'))
      .not.toHaveAttribute('readonly');
  });

  it('gives an Editor import, links and details, but no publish and a read-only public title', async () => {
    serve();
    const screen = await openMap('editor');
    await expect.element(screen.getByTestId('wayfinding-import')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-make-link')).toBeVisible();
    expect(screen.getByTestId('wayfinding-version-publish').query()).toBeNull();
    await expect
      .element(screen.getByTestId('wayfinding-draft-waiting'))
      .toHaveTextContent(
        'A draft is not published yet: visitors do not see it. An Admin or Owner publishes it.',
      );
    await screen.getByTestId('wayfinding-edit').click();
    const dialog = screen.getByTestId('wayfinding-details-dialog');
    await expect
      .element(dialog.getByTestId('wayfinding-details-title'))
      .toHaveAttribute('readonly');
    await expect.element(dialog.getByText(/An Admin or Owner changes it\./)).toBeVisible();
    // A rename sends the name alone, never the title the Editor may not change.
    api.patchWayfindingMap.mockResolvedValue({ ...MAP, name: 'South campus' });
    await dialog.getByTestId('wayfinding-details-name').fill('South campus');
    await dialog.getByTestId('wayfinding-details-submit').click();
    expect(api.patchWayfindingMap).toHaveBeenCalledWith(MAP.id, { name: 'South campus' });
  });

  it('shows a Viewer the versions and links, and nothing to change', async () => {
    serve(MAP, [], []);
    const screen = await openMap('viewer');
    await expect
      .element(screen.getByTestId('wayfinding-no-versions'))
      .toHaveTextContent('This map has no version yet. An editor imports the map file.');
    await expect
      .element(screen.getByTestId('wayfinding-no-links'))
      .toHaveTextContent('This map has no link yet. An editor makes links and prints their codes.');
    for (const id of [
      'wayfinding-edit',
      'wayfinding-delete',
      'wayfinding-import',
      'wayfinding-make-link',
    ]) {
      expect(screen.getByTestId(id).query(), id).toBeNull();
    }
  });

  it('with the switch off offers only the removals the API still takes', async () => {
    serve();
    const screen = await openMap('owner', false);
    await expect.element(screen.getByTestId('wayfinding-off')).toHaveTextContent(WAYFINDING_OFF);
    await expect.element(screen.getByTestId('wayfinding-version-withdraw')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-delete')).toBeVisible();
    for (const id of [
      'wayfinding-edit',
      'wayfinding-import',
      'wayfinding-make-link',
      'wayfinding-version-publish',
    ]) {
      expect(screen.getByTestId(id).query(), id).toBeNull();
    }
  });

  it('chooses its sentences by role alone, also with the switch off (L1)', async () => {
    serve(MAP, [], []);
    const screen = await openMap('editor', false);
    await shows(
      screen.getByTestId('wayfinding-no-versions'),
      'Import the map file to make a draft.',
    );
    await shows(screen.getByTestId('wayfinding-no-links'), 'Make a link, then print its code');
  });

  it.each([
    ['editor', 'To stop it, revoke the link.'],
    ['viewer', 'An editor revokes the link to stop it.'],
  ] as const)('tells %s who may stop a link, under its address (L2)', async (role, sentence) => {
    serve();
    const screen = await openMap(role);
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Show code and address' }).click();
    await shows(screen.getByTestId('wayfinding-code-dialog'), sentence);
  });

  it('offers an Editor the published places in a link’s window, and a Viewer none (CMS-210)', async () => {
    serve();
    const open = async (role: Role) => {
      const screen = await openMap(role);
      await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
      await screen.getByRole('menuitem', { name: 'Show code and address' }).click();
      return screen.getByTestId('wayfinding-code-dialog');
    };
    const editors = await open('editor');
    await editors.getByTestId('wayfinding-code-to').selectOptions('Front gate (Ground)');
    await expect
      .element(editors.getByTestId('wayfinding-code-address'))
      .toHaveTextContent(`${SIGN.address ?? ''}&to=front-gate`);
    // The hidden plant room is offered to nobody.
    expect(editors.getByTestId('wayfinding-code-to').element().textContent).not.toContain('Plant');
    await cleanup();
    api.getWayfindingVersionDocument.mockClear();

    const viewers = await open('viewer');
    await expect.element(viewers.getByTestId('wayfinding-code-address')).toBeVisible();
    await expect.element(viewers.getByTestId('wayfinding-code-to')).not.toBeInTheDocument();
    await expect.element(viewers.getByTestId('wayfinding-code-from')).not.toBeInTheDocument();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
  });

  it('offers the places of the version published now, not when the page was loaded (CMS-210)', async () => {
    serve();
    const screen = await openMap('editor');
    await expect.element(screen.getByText('Main entrance sign')).toBeVisible();
    // A colleague publishes a version with the plant room shown.
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: DRAFT.id });
    api.getWayfindingVersionDocument.mockResolvedValue(
      JSON.parse(JSON.stringify(inventedMap()).replaceAll('"hidden"', '"public"')),
    );
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Show code and address' }).click();
    const code = screen.getByTestId('wayfinding-code-dialog');
    await code.getByTestId('wayfinding-code-to').selectOptions('Plant room (Ground)');
    await expect
      .element(code.getByTestId('wayfinding-code-address'))
      .toHaveTextContent(`${SIGN.address ?? ''}&to=plant`);
  });

  it('names the one kiosk a link with no starting place starts at, in the list of links (CMS-210)', async () => {
    serve();
    api.getWayfindingVersionDocument.mockResolvedValue(
      JSON.parse(JSON.stringify(inventedMap()).replace('"kind":"information"', '"kind":"kiosk"')),
    );
    const screen = await openMap('editor');
    await shows(
      screen.getByTestId(`wayfinding-link-${SIGN.id}`),
      'None: visitors start at the kiosk, Visitor kiosk (Ground)',
    );
  });

  it('offers an Editor the places with the switch off too: they are only read (CMS-210)', async () => {
    serve();
    const screen = await openMap('editor', false);
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Show code and address' }).click();
    await expect
      .element(screen.getByTestId('wayfinding-code-dialog').getByTestId('wayfinding-code-to'))
      .toBeVisible();
  });

  it('never shows a link’s token outside its code dialog', async () => {
    serve();
    const screen = await openMap('owner');
    await expect.element(screen.getByText('Main entrance sign')).toBeVisible();
    await expect.element(screen.getByText('42 opens')).toBeVisible();
    expect(document.body.textContent).not.toContain(LINK_TOKEN);
  });
});

describe('opens by day', () => {
  const tooLarge = new ApiRequestError({
    status: 422,
    code: 'report_too_large',
    message: 'Choose a shorter date range.',
    fromApi: true,
  });
  const row = { day: '2026-12-15', linkId: OLD.id, label: OLD.label, opens: 17 };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T15:00:00Z')); // Already the 31st in Melbourne.
    serve();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets a Viewer read the last 30 site days, change dates and save the same range as CSV', async () => {
    serve({ ...MAP, siteId: WID(7) });
    api.listSites.mockResolvedValue([
      { id: WID(7), name: 'Station', timezone: 'Australia/Melbourne' },
    ]);
    api.getWayfindingLinkOpens.mockResolvedValue({ rows: [row] });
    const file = new Blob(['invented CSV']);
    api.getWayfindingLinkOpensExport.mockResolvedValue(file);
    const screen = await openMap('viewer');
    await expect.element(screen.getByText('42 opens')).toBeVisible();
    expect(api.getWayfindingLinkOpens).not.toHaveBeenCalled();
    await screen.getByRole('button', { name: 'Opens by day' }).click();
    const table = screen.getByRole('table', { name: 'Opens by day' });
    await expect.element(table.getByText('Old gate sign')).toBeVisible();
    await expect.element(table.getByText('17')).toBeVisible();
    await expect.element(screen.getByText(/site time zone, or UTC without a site/)).toBeVisible();
    expect(api.getWayfindingLinkOpens).toHaveBeenCalledWith(
      MAP.id,
      { from: '2026-12-02', to: '2026-12-31' },
      expect.any(AbortSignal),
    );
    await screen.getByLabelText('From').fill('2026-10-01');
    await screen.getByLabelText('To').fill('2026-12-15');
    const range = { from: '2026-10-01', to: '2026-12-15' };
    await screen.getByRole('button', { name: 'Download CSV' }).click();
    expect(api.getWayfindingLinkOpens).toHaveBeenLastCalledWith(
      MAP.id,
      range,
      expect.any(AbortSignal),
    );
    expect(api.getWayfindingLinkOpensExport).toHaveBeenCalledWith(
      MAP.id,
      range,
      expect.any(AbortSignal),
    );
    await expect
      .poll(() => saveCsv.mock.calls)
      .toEqual([['link-opens-2026-10-01-to-2026-12-15.csv', file]]);
    await screen.getByRole('button', { name: 'Back to links' }).click();
    await expect.element(screen.getByText('42 opens')).toBeVisible();
  });

  it('defaults to UTC without a site, shows loading and empty states, and blocks invalid ranges', async () => {
    let finish: () => void = () => undefined;
    api.getWayfindingLinkOpens.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ rows: [] });
      }),
    );
    const screen = await openMap('viewer', false);
    await screen.getByRole('button', { name: 'Opens by day' }).click();
    await expect.element(screen.getByText('Loading opens…')).toBeVisible();
    await expect.element(screen.getByLabelText('From')).toHaveValue('2026-12-01');
    await expect.element(screen.getByLabelText('To')).toHaveValue('2026-12-30');
    finish();
    await expect.element(screen.getByText('No links were opened on these dates.')).toBeVisible();
    api.getWayfindingLinkOpens.mockClear();
    await screen.getByLabelText('To').fill('2026-11-30');
    await expect.element(screen.getByText(/on or after the start date/)).toBeVisible();
    await screen.getByLabelText('To').fill('2027-03-03');
    await expect.element(screen.getByText(/up to 92 days/)).toBeVisible();
    expect(api.getWayfindingLinkOpens).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Download CSV' }).query()).toBeNull();
  });

  it('retries a failed load, pages through rows and shows a size refusal for either format', async () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      ...row,
      linkId: WID(i + 10),
      label: `Sign ${String(i + 1)}`,
    }));
    api.getWayfindingLinkOpens.mockRejectedValue(new Error('Offline'));
    const screen = await openMap('viewer');
    await screen.getByRole('button', { name: 'Opens by day' }).click();
    await expect.element(screen.getByText('The report could not be loaded')).toBeVisible();
    api.getWayfindingLinkOpens.mockResolvedValue({ rows });
    await screen.getByRole('button', { name: 'Try again' }).click();
    await screen.getByRole('button', { name: 'Next page' }).click();
    await expect.element(screen.getByText('Sign 11')).toBeVisible();
    api.getWayfindingLinkOpensExport.mockRejectedValue(tooLarge);
    await screen.getByRole('button', { name: 'Download CSV' }).click();
    await expect.element(screen.getByText('Choose a shorter date range.')).toBeVisible();
    expect(saveCsv).not.toHaveBeenCalled();
    api.getWayfindingLinkOpens.mockRejectedValue(tooLarge);
    await screen.getByLabelText('From').fill('2026-11-01');
    await expect.element(screen.getByText('This report is too large')).toBeVisible();
    expect(screen.getByText('Sign 11').query()).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' }).query()).toBeNull();
  });

  it('drops a pending download when the dates change', async () => {
    api.getWayfindingLinkOpens.mockResolvedValue({ rows: [row] });
    let finish: () => void = () => undefined;
    api.getWayfindingLinkOpensExport.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve(new Blob(['stale CSV']));
      }),
    );
    const screen = await openMap('viewer');
    await screen.getByRole('button', { name: 'Opens by day' }).click();
    await screen.getByRole('button', { name: 'Download CSV' }).click();
    await screen.getByLabelText('From').fill('2026-12-03');
    finish();
    await expect.element(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    expect(saveCsv).not.toHaveBeenCalled();
  });
});

describe('reading a map again', () => {
  it('still shows what a refresh was fetching when the details are saved before it answers', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('editor');
    await expect.element(screen.getByRole('heading', { level: 1, name: MAP.name })).toBeVisible();
    // A colleague imported a draft. Refresh is pressed, and its answer is slow.
    let answerSlow: (versions: WayfindingVersionDto[]) => void = () => undefined;
    api.listWayfindingVersions.mockImplementationOnce(
      () =>
        new Promise<WayfindingVersionDto[]>((resolve) => {
          answerSlow = resolve;
        }),
    );
    await screen.getByTestId('wayfinding-map-refresh').click();
    const renamed = { ...MAP, name: 'South campus' };
    serve(renamed, [DRAFT, PUBLISHED]);
    api.patchWayfindingMap.mockResolvedValue(renamed);
    await screen.getByTestId('wayfinding-edit').click();
    const dialog = screen.getByTestId('wayfinding-details-dialog');
    await dialog.getByTestId('wayfinding-details-name').fill('South campus');
    await dialog.getByTestId('wayfinding-details-submit').click();
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'South campus' }))
      .toBeVisible();
    // The slow answer started before the save and is dropped: the page reads once more.
    answerSlow([DRAFT, PUBLISHED]);
    await expect.element(screen.getByTestId(`wayfinding-version-${DRAFT.id}`)).toBeVisible();
    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'South campus' }))
      .toBeVisible();
  });

  it('says the map is gone when a refresh finds it deleted, and offers nothing to do on it', async () => {
    serve();
    const screen = await openMap('owner');
    await expect.element(screen.getByTestId('wayfinding-version-publish')).toBeVisible();
    api.getWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 404,
        code: 'not_found',
        message: 'No such map.',
        requestId: 'req_9',
        fromApi: true,
      }),
    );
    await screen.getByTestId('wayfinding-map-refresh').click();
    await expect.element(screen.getByTestId('wayfinding-map-missing')).toBeVisible();
    await expect.element(screen.getByRole('link', { name: 'Go to all maps' })).toBeVisible();
    for (const control of ['wayfinding-edit', 'wayfinding-import', 'wayfinding-version-publish']) {
      expect(screen.getByTestId(control).query()).toBeNull();
    }
  });

  it('keeps the page and says so when a refresh fails for another reason', async () => {
    serve();
    const screen = await openMap('owner');
    await expect.element(screen.getByTestId('wayfinding-version-publish')).toBeVisible();
    api.getWayfindingMap.mockRejectedValueOnce(new Error('offline'));
    await screen.getByTestId('wayfinding-map-refresh').click();
    await expect.element(screen.getByText('The map could not be refreshed')).toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-version-publish')).toBeVisible();
  });
});

describe('import and publish', () => {
  it('keeps the import window and its file when the file picker is cancelled (CMS-175)', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const field = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(field, mapFile(inventedMap()));
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
    // The member opens the picker again and presses its Cancel: the browser sends the field a
    // `cancel` event that bubbles to the window.
    field.element().dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }));
    // The window's handler runs synchronously, and a closed window would render at once.
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
    expect(dialog.element()).toHaveAttribute('open');
    await expect.element(dialog.getByTestId('wayfinding-import-submit')).toBeVisible();
  });

  it.each([
    [
      'the three files of a map of the older kind',
      () => {
        const { roads, places, areas } = inventedFormat1();
        return [
          mapFile(roads, 'Yard roads.geojson'),
          mapFile(places, 'Yard places.geojson'),
          mapFile(areas, 'Yard areas.geojson'),
        ];
      },
      SEVERAL_FILES,
    ],
    [
      'one layer of such a map alone',
      () => [mapFile(inventedFormat1().roads, 'roads.geojson')],
      NOT_A_WHOLE_MAP,
    ],
    [
      'a file that is no map at all',
      () => [new File(['Minutes of the meeting'], 'notes.json', { type: 'application/json' })],
      'This file is not JSON. Export the map again as GeoJSON from the tool that made it.',
    ],
  ])('refuses %s with a sentence, and uploads nothing', async (_what, files, sentence) => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await userEvent.upload(dialog.getByTestId('wayfinding-import-file'), files());
    await shows(dialog.getByTestId('wayfinding-import-faults'), sentence);
    expect(dialog.getByTestId('wayfinding-import-summary').query()).toBeNull();
    const submit = dialog.getByTestId('wayfinding-import-submit');
    await expect.element(submit).toHaveAttribute('aria-disabled', 'true');
    await submit.click({ force: true });
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('says of the map file only what can be imported', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await expect
      .element(dialog.getByText('A format 2 map is one .json or .geojson file.', { exact: true }))
      .toBeVisible();
    expect(dialog.element().textContent).not.toMatch(/format 1|three files/i);
  });

  it('checks the file in the browser, lists its faults, and sends nothing until they are fixed', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const broken = inventedMap();
    const places = broken['places'] as { features: { geometry: { coordinates: number[] } }[] };
    places.features[1]!.geometry.coordinates = [135.0009, -29.9996];
    await userEvent.upload(dialog.getByTestId('wayfinding-import-file'), mapFile(broken));
    const faults = dialog.getByTestId('wayfinding-import-faults');
    await shows(faults, 'Places, feature 2 kiosk');
    await shows(faults, 'place_far_from_path');
    await expect
      .element(dialog.getByTestId('wayfinding-import-submit'))
      .toHaveAttribute('aria-disabled', 'true');
    expect(api.importWayfindingVersion).not.toHaveBeenCalled();
  });

  it('says when the browser could not read the file, and lets the same file be chosen again (L5)', async () => {
    serve(MAP, [PUBLISHED]);
    vi.spyOn(File.prototype, 'text').mockRejectedValueOnce(new Error('gone'));
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const input = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(input, mapFile(inventedMap()));
    await shows(dialog.getByTestId('wayfinding-import-faults'), READ_FAILED_MESSAGE);
    expect((input.element() as HTMLInputElement).value).toBe('');
    await userEvent.upload(input, mapFile(inventedMap()));
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
  });

  it('empties the picker after a pick that passes too, and names the file it took, so the same file changed can be chosen again', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const input = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(input, mapFile(inventedMap(), 'yard.json'));
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
    // A browser sends no change event for a picker that still holds the file chosen again.
    expect((input.element() as HTMLInputElement).value).toBe('');
    // The emptied picker reads "No file chosen", so the dialog says which file it took, and the
    // picker is described by that line.
    const files = dialog.getByTestId('wayfinding-import-files');
    await expect.element(files).toHaveTextContent('Last chosen: yard.json');
    await expect.element(input).toHaveAccessibleDescription(/Last chosen: yard\.json$/);
  });

  it('lists the server’s refusal the same way', async () => {
    serve(MAP, [PUBLISHED]);
    api.importWayfindingVersion.mockRejectedValue(
      new ApiRequestError({
        status: 400,
        code: 'validation_failed',
        message: 'The map is not valid.',
        details: [
          { path: 'paths.features.0', message: 'Two paths cross. Split them. (paths_cross)' },
        ],
        requestId: 'req_1',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await userEvent.upload(dialog.getByTestId('wayfinding-import-file'), mapFile(inventedMap()));
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
    await dialog.getByTestId('wayfinding-import-submit').click();
    await expect.element(dialog.getByText('The server’s check refused this map')).toBeVisible();
    await shows(dialog.getByTestId('wayfinding-import-faults'), 'Paths, feature 1');
  });

  it('imports a draft, previews what visitors will see, and publishes it with the W4 confirmation', async () => {
    serve(MAP, [PUBLISHED]);
    const imported = wayfindingVersion(3, { importedAt: '2026-12-19T05:00:00.000Z' });
    api.importWayfindingVersion.mockImplementation(() => {
      api.listWayfindingVersions.mockResolvedValue([imported, PUBLISHED]);
      return Promise.resolve(imported);
    });
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    await userEvent.upload(dialog.getByTestId('wayfinding-import-file'), mapFile(inventedMap()));
    await expect
      .element(dialog.getByTestId('wayfinding-import-summary'))
      .toHaveTextContent(
        'Visitors would see 2 places on 1 level, 1 path. Some features are hidden from them.',
      );
    await dialog.getByTestId('wayfinding-import-submit').click();
    // The checked document is what was sent: the normalised map, never the file's own text.
    const sent = api.importWayfindingVersion.mock.calls[0];
    expect(sent?.[0]).toBe(MAP.id);

    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    // The dialog opens at the top of what visitors will see, not at the confirmation under it:
    // a long list of places must not be scrolled past before it was read.
    await expect
      .element(publish.getByRole('heading', { name: 'What visitors will see' }))
      .toHaveFocus();
    await expect
      .element(publish.getByTestId('wayfinding-publish-shown'))
      .toHaveTextContent('2 places on 1 level, 1 path');
    await expect
      .element(publish.getByTestId('wayfinding-publish-hidden'))
      .toHaveTextContent('Places: 1 hidden; Paths: 1 hidden');
    // The public part itself, not only its counts: every place visitors will see, under its
    // level, and no hidden one, so the member confirms the sentence of W4 on what is shown.
    const places = publish.getByTestId('wayfinding-publish-places');
    await shows(places, 'Ground');
    await shows(places, 'Front gate');
    await shows(places, 'Visitor kiosk');
    await expect.element(publish).not.toMatchTextContent(/Plant room/);
    await expect.element(publish.getByText(MAP.publicTitle)).toBeVisible();
    // Nothing can be sent until the sentence is confirmed.
    await expect
      .element(publish.getByTestId('wayfinding-publish-submit'))
      .toHaveAttribute('aria-disabled', 'true');
    api.publishWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: imported.id });
    // The sentence of W4, word for word, is the confirmation's label.
    await expect.element(publish.getByText(PUBLISH_CONFIRMATION_SENTENCE)).toBeVisible();
    await publish.getByTestId('wayfinding-publish-confirm').click();
    await publish.getByTestId('wayfinding-publish-submit').click();
    expect(api.publishWayfindingMap).toHaveBeenCalledWith(MAP.id, {
      versionId: imported.id,
      replacesVersionId: PUBLISHED.id,
      confirmation: 'public_and_safe_1',
      confirms: NOTHING_NEW,
    });
  });

  it('reads a version this tab did not check from the server, and asks for the confirmation only once it shows what visitors will see', async () => {
    serve();
    // The version to publish, and what visitors see now, which it is compared with.
    const waiting: ((value: unknown) => void)[] = [];
    api.getWayfindingVersionDocument.mockImplementation(
      () =>
        new Promise((resolve) => {
          waiting.push(resolve);
        }),
    );
    const answer = (value: unknown) => {
      for (const resolve of waiting) resolve(value);
    };
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
    answer(inventedMap());
    await expect
      .element(publish.getByTestId('wayfinding-publish-shown'))
      .toHaveTextContent('2 places on 1 level, 1 path');
    // The places themselves are listed on this path too, and the hidden one is not.
    await shows(publish.getByTestId('wayfinding-publish-places'), 'Visitor kiosk');
    await expect.element(publish).not.toMatchTextContent(/Plant room/);
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    expect(api.getWayfindingVersionDocument).toHaveBeenCalledWith(
      MAP.id,
      DRAFT.id,
      expect.anything(),
    );
  });

  it('T24: names every place a publish makes public that visitors do not see now, before the confirmation', async () => {
    const next = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of [...next.places.features, ...next.paths.features]) {
      properties['audience'] = 'public';
    }
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id ? Promise.resolve(next) : Promise.resolve(inventedMap()),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await expect
      .element(publish.getByText('1 place becomes public that visitors do not see now'))
      .toBeVisible();
    await expect
      .element(publish.getByTestId('wayfinding-publish-added'))
      .toHaveTextContent('Plant room (Ground)');
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
  });

  it('T24: names a defibrillator that becomes public as one, also when nothing is published', async () => {
    const next = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of [...next.places.features, ...next.paths.features]) {
      properties['audience'] = 'public';
    }
    // A hidden room in the version before, called by where it is.
    Object.assign(next.places.features[2]?.properties ?? {}, { name: 'North foyer', kind: 'aed' });
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id ? Promise.resolve(next) : Promise.resolve(inventedMap()),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    const words = 'North foyer (Ground), Defibrillator (AED)';
    await expect.element(publish.getByTestId('wayfinding-publish-added')).toHaveTextContent(words);
    await shows(
      publish.getByTestId('wayfinding-publish-places'),
      'North foyer, Defibrillator (AED)',
    );
    await screen.unmount();

    // With nothing to compare with, the list of every place is the only one.
    serve({ ...MAP, publishedVersionId: null }, [DRAFT]);
    api.getWayfindingVersionDocument.mockResolvedValue(next);
    const first = await openMap('admin');
    await first.getByTestId('wayfinding-version-publish').click();
    await shows(first.getByTestId('wayfinding-publish-places'), 'North foyer, Defibrillator (AED)');
  });

  it('T24: says so when what visitors see now could not be read, or nothing is published', async () => {
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id
        ? Promise.resolve(inventedMap())
        : Promise.reject(new Error('The server could not be reached.')),
    );
    const unread = await openMap('admin');
    await unread.getByTestId('wayfinding-version-publish').click();
    await expect.element(unread.getByText('What visitors see now could not be read')).toBeVisible();
    await unread.unmount();

    serve({ ...MAP, publishedVersionId: null }, [DRAFT]);
    const first = await openMap('admin');
    await first.getByTestId('wayfinding-version-publish').click();
    await expect.element(first.getByText('Every place below becomes public')).toBeVisible();
  });

  it('T24: never shows one version’s places at the publish of another whose read failed', async () => {
    const other = wayfindingVersion(8, { importedAt: '2026-12-19T05:00:00.000Z' });
    serve(MAP, [other, DRAFT, PUBLISHED]);
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === other.id
        ? Promise.reject(new Error('The server could not be reached.'))
        : Promise.resolve(inventedMap()),
    );
    const screen = await openMap('admin');
    const buttons = screen.getByTestId('wayfinding-version-publish');
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await buttons.nth(1).click();
    await shows(publish.getByTestId('wayfinding-publish-places'), 'Visitor kiosk');
    await publish.getByRole('button', { name: 'Cancel' }).click();
    await buttons.nth(0).click();
    await expect
      .element(publish.getByText('What visitors will see could not be read'))
      .toBeVisible();
    expect(publish.getByTestId('wayfinding-publish-places').query()).toBeNull();
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
  });

  it('T24: waits for what visitors see now before the confirmation, and shows no other version’s places meanwhile', async () => {
    const other = wayfindingVersion(8, { importedAt: '2026-12-19T05:00:00.000Z' });
    serve(MAP, [other, DRAFT, PUBLISHED]);
    let answerNow: (document: unknown) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) => {
      if (id === other.id) return new Promise(() => undefined);
      return id === DRAFT.id
        ? Promise.resolve(inventedMap())
        : new Promise((resolve) => {
            answerNow = resolve;
          });
    });
    const screen = await openMap('admin');
    const buttons = screen.getByTestId('wayfinding-version-publish');
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await buttons.nth(1).click();
    await shows(publish.getByTestId('wayfinding-publish-places'), 'Visitor kiosk');
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
    answerNow(inventedMap());
    await expect
      .element(publish.getByText('No place becomes public that visitors do not see now'))
      .toBeVisible();
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeEnabled();

    // Another version, still being read: nothing of the first stands at its publish.
    await publish.getByRole('button', { name: 'Cancel' }).click();
    await buttons.nth(0).click();
    await expect.element(publish.getByText('Reading what visitors will see…')).toBeVisible();
    expect(publish.getByTestId('wayfinding-publish-places').query()).toBeNull();
    await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeDisabled();
  });

  it('T24: names the places that get another name, and the rooms that stay public under the old one', async () => {
    const next = withRoom(inventedMap(), 'Visitor kiosk') as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of next.places.features) {
      if (properties['ref'] === 'kiosk') properties['name'] = 'Cash office';
    }
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : withRoom(inventedMap(), 'Visitor kiosk')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(
      publish.getByTestId('wayfinding-publish-relabelled'),
      'Visitor kiosk (Ground) → Cash office (Ground)',
    );
    await shows(
      publish.getByTestId('wayfinding-publish-rooms'),
      'The room “Visitor kiosk” keeps its name on the visitors’ map (Ground), although its place is now “Cash office”.',
    );
  });

  it('T24: names a place that gets another use or moves, a level with nothing on it, and counts the ways that stop being step-free', async () => {
    type Feature = { geometry: { coordinates: number[] }; properties: Record<string, unknown> };
    const next = inventedMap() as unknown as Record<
      'levels' | 'places' | 'paths',
      { features: Feature[] }
    >;
    const [ground] = next.levels.features;
    const [gate, kiosk] = next.places.features;
    const [path] = next.paths.features;
    if (ground === undefined || gate === undefined || kiosk === undefined || path === undefined)
      throw new Error('yard');
    // The kiosk becomes a defibrillator, the gate moves 9.6 m east, the path gets a step, and a
    // roof with nothing on it is public.
    kiosk.properties['kind'] = 'aed';
    gate.geometry.coordinates[0] = 135.00011;
    path.properties['step_free'] = false;
    next.levels.features.push({
      ...ground,
      properties: { ...ground.properties, ref: 'roof', ordinal: 1, name: 'Roof', short_name: 'R' },
    });
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : inventedMap()),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(
      publish.getByTestId('wayfinding-publish-reused'),
      'Visitor kiosk (Ground): Information → Defibrillator',
    );
    await shows(publish.getByTestId('wayfinding-publish-moved'), 'Front gate (Ground): 10 m');
    await shows(publish.getByTestId('wayfinding-publish-empty-levels'), 'Roof');
    await expect
      .element(publish.getByTestId('wayfinding-publish-stepped'))
      .toHaveTextContent('1 path that visitors use now is no longer step-free.');
    await expect
      .element(publish.getByText('No place becomes public, but other parts of the map do'))
      .toBeVisible();
    await shows(publish, '1 place that visitors see now gets another use:');
    await shows(publish, '1 place that visitors see now moves by a metre or more:');
    await shows(publish, '1 level becomes public with no place or room on it:');
  });

  it('T24: a place that only gets another use is a warning, not a publish that changes nothing', async () => {
    const next = inventedMap() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of next.places.features) {
      if (properties['ref'] === 'kiosk') properties['kind'] = 'first_aid';
    }
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : inventedMap()),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    const list = publish.getByTestId('wayfinding-publish-reused');
    await shows(list, 'Visitor kiosk (Ground): Information → First aid');
    expect(list.element().closest('.tx-banner')?.classList.contains('tx-banner--warn')).toBe(true);
  });

  it('T24: names a room that becomes public, counts the paths that do, and does not say that it stays', async () => {
    // The kiosk is hidden in both. Its room and the second path are hidden now and public next.
    const version = (audience: 'public' | 'hidden') => {
      const map = withRoom(inventedMap(), 'Store') as unknown as Record<
        'areas' | 'paths' | 'places',
        { features: { properties: Record<string, unknown> }[] }
      >;
      Object.assign(map.areas.features[0]!.properties, { audience });
      Object.assign(map.paths.features[1]!.properties, { audience });
      Object.assign(map.places.features[1]!.properties, { audience: 'hidden' });
      return map;
    };
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(version(id === DRAFT.id ? 'public' : 'hidden')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(publish, 'No place becomes public, but other parts of the map do');
    await shows(publish, '1 room or other area becomes public that visitors do not see now:');
    await shows(publish.getByTestId('wayfinding-publish-added-areas'), '“Store” (Ground)');
    await shows(publish, '1 path becomes public that visitors do not see now.');
    await shows(
      publish.getByTestId('wayfinding-publish-rooms'),
      'The room “Store” becomes public on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors will see it and its name.',
    );
    expect(publish.getByText(/stays on the visitors’ map/).query()).toBeNull();
  });

  /** The yard with a public room round its kiosk, which is hidden. */
  const hiddenKioskInRoom = () => {
    const next = withRoom(inventedMap(), 'visitor KIOSK') as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    for (const { properties } of next.places.features) {
      if (properties['ref'] === 'kiosk') properties['audience'] = 'hidden';
    }
    return next;
  };

  it('T24: with nothing published, names the rooms and counts the paths that become public, and no room “stays”', async () => {
    serve({ ...MAP, publishedVersionId: null }, [DRAFT]);
    api.getWayfindingVersionDocument.mockResolvedValue(hiddenKioskInRoom());
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(publish, 'Every place below becomes public');
    await shows(publish, '1 room or other area becomes public that visitors do not see now:');
    await shows(publish.getByTestId('wayfinding-publish-added-areas'), '“visitor KIOSK” (Ground)');
    await shows(publish, '1 path becomes public that visitors do not see now.');
    // The places are the list below, not said twice.
    expect(publish.getByTestId('wayfinding-publish-added').query()).toBeNull();
    // Visitors see nothing now, so the room of the hidden place does not stay: it comes. Once.
    await shows(
      publish.getByTestId('wayfinding-publish-rooms'),
      'The room “visitor KIOSK” becomes public on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors will see it and its name.',
    );
    expect(publish.getByText(/stays on the visitors’ map/).query()).toBeNull();
    expect(publish.getByText(/so visitors still see the room and its name/).query()).toBeNull();
  });

  it('T24: lists the public rooms in neutral words when what visitors see now could not be read', async () => {
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id
        ? Promise.resolve(hiddenKioskInRoom())
        : Promise.reject(new Error('The server could not be reached.')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(publish, 'What visitors see now could not be read');
    await shows(publish, 'Visitors will see 1 room or other area:');
    await shows(publish.getByTestId('wayfinding-publish-added-areas'), '“visitor KIOSK” (Ground)');
    await shows(publish, 'Visitors will see 1 path.');
    await shows(
      publish.getByTestId('wayfinding-publish-rooms'),
      'The room “visitor KIOSK” is on the visitors’ map (Ground), although its place “Visitor kiosk” is hidden: visitors see it and its name.',
    );
    // Nothing is called new, and nothing is said to stay: neither is known.
    expect(publish.getByText(/that visitors do not see now/).query()).toBeNull();
    expect(publish.getByText(/becomes public|stays on/).query()).toBeNull();
  });

  it('names each walk, lift and room that changes, and asks whether the changed ways were walked', async () => {
    type Loose = Record<
      'areas' | 'paths' | 'connectors',
      { features: { properties: Record<string, unknown> }[] }
    >;
    const next = inventedHall() as unknown as Loose;
    next.paths.features[1]!.properties['oneway'] = 'all';
    next.paths.features.splice(2, 1);
    next.connectors.features.splice(0, 1);
    const now = withRoom(inventedHall(), 'Old shop') as unknown as Loose;
    now.areas.features[0]!.properties['level'] = 'G';
    serve();
    let read = true;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id
        ? Promise.resolve(next)
        : read
          ? Promise.resolve(now)
          : Promise.reject(new Error('The server could not be reached.')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    const gone = publish.getByTestId('wayfinding-publish-gone-ways');
    await shows(gone, 'North lift (lift, Ground and Level 1)');
    await shows(gone, 'Path near Cafe (Ground)');
    await shows(
      publish.getByTestId('wayfinding-publish-changed-ways'),
      'Long hall, between Main entrance and Cafe (Ground): now one way, towards Cafe',
    );
    await shows(publish.getByTestId('wayfinding-publish-gone-areas'), '“Old shop” (Ground)');

    // The question is asked, is not sent, and holds the publish until it is answered.
    const submit = publish.getByTestId('wayfinding-publish-submit');
    await publish.getByTestId('wayfinding-publish-confirm').click();
    await expect.element(submit).toHaveAttribute('aria-disabled', 'true');
    await publish.getByTestId('wayfinding-publish-walked').click();
    await expect.element(submit).not.toHaveAttribute('aria-disabled');
    api.publishWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: DRAFT.id });
    await submit.click();
    expect(api.publishWayfindingMap).toHaveBeenCalledWith(MAP.id, {
      versionId: DRAFT.id,
      replacesVersionId: PUBLISHED.id,
      confirmation: 'public_and_safe_1',
      confirms: NOTHING_NEW,
    });
    await screen.unmount();

    // Not read: nothing is called changed, and the question is asked, since it may be so.
    serve();
    read = false;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id ? Promise.resolve(next) : Promise.reject(new Error('No answer.')),
    );
    const unread = await openMap('admin');
    await unread.getByTestId('wayfinding-version-publish').click();
    await expect.element(unread.getByTestId('wayfinding-publish-walked')).toBeEnabled();
    expect(unread.getByTestId('wayfinding-publish-gone-ways').query()).toBeNull();
    // What was answered then does not stand for a comparison read afterwards.
    await unread.getByTestId('wayfinding-publish-walked').click();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : now),
    );
    await unread.getByRole('button', { name: 'Try again' }).first().click();
    await expect.element(unread.getByTestId('wayfinding-publish-gone-ways')).toBeVisible();
    await expect.element(unread.getByTestId('wayfinding-publish-walked')).not.toBeChecked();
  });

  it('asks whether ways were walked for one that comes and a place that comes or moves, not when none does', async () => {
    serve();
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    await expect.element(screen.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    expect(screen.getByTestId('wayfinding-publish-walked').query()).toBeNull();
    await screen.unmount();

    // The ways are the same, and visitors are sent to a door they were not sent to before.
    const now = inventedMap() as unknown as { places: { features: unknown[] } };
    now.places.features.shift();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? inventedMap() : now),
    );
    const more = await openMap('admin');
    await more.getByTestId('wayfinding-version-publish').click();
    await expect.element(more.getByTestId('wayfinding-publish-walked')).toBeEnabled();
    expect(more.getByTestId('wayfinding-publish-new-ways').query()).toBeNull();
    await more.unmount();

    // Nor to where a place stands now that is moved, by 50 m here.
    type Placed = { places: { features: { geometry: { coordinates: number[] } }[] } };
    const moved = inventedMap() as unknown as Placed;
    moved.places.features[0]!.geometry.coordinates[1]! += 0.00045;
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? inventedMap() : moved),
    );
    const other = await openMap('admin');
    await other.getByTestId('wayfinding-version-publish').click();
    await expect.element(other.getByTestId('wayfinding-publish-moved')).toBeVisible();
    await expect.element(other.getByTestId('wayfinding-publish-walked')).toBeEnabled();
    await other.unmount();

    // Nor to another floor, though the place stays at the same spot of the plan.
    const upstairs = inventedHall() as unknown as {
      places: { features: { properties: Record<string, unknown> }[] };
    };
    upstairs.places.features[1]!.properties['level'] = '1';
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? upstairs : inventedHall()),
    );
    const floor = await openMap('admin');
    await floor.getByTestId('wayfinding-version-publish').click();
    await expect.element(floor.getByTestId('wayfinding-publish-walked')).toBeEnabled();
    expect(floor.getByTestId('wayfinding-publish-moved').query()).toBeNull();
    await floor.unmount();

    // A way that only comes is named, and asked about.
    const fewer = inventedHall() as unknown as { paths: { features: unknown[] } };
    fewer.paths.features.splice(2, 1);
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? inventedHall() : fewer),
    );
    const comes = await openMap('admin');
    await comes.getByTestId('wayfinding-version-publish').click();
    await shows(comes.getByTestId('wayfinding-publish-confirms'), '1. Path near Cafe (Ground)');
    // Said once: with its tick, not among the other new ways too.
    expect(comes.getByTestId('wayfinding-publish-new-ways').query()).toBeNull();
    await expect.element(comes.getByTestId('wayfinding-publish-walked')).toBeEnabled();
  });

  /** The publish window of a change against the invented hall. */
  const publishOf = async (change: (map: HallMap) => void) => {
    const next = inventedHall() as unknown as HallMap;
    change(next);
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : inventedHall()),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    await expect.element(screen.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    return screen;
  };
  type HallMap = Record<
    'levels' | 'areas' | 'paths' | 'connectors',
    { features: { properties: Record<string, unknown> }[] }
  >;

  it('does not ask who walked a way when only names change, and asks it in words that fit a way that only goes', async () => {
    const renamed = await publishOf(({ paths, levels }) => {
      paths.features[1]!.properties['name'] = 'Main hall';
      levels.features[1]!.properties['name'] = 'Upper';
    });
    await shows(
      renamed.getByTestId('wayfinding-publish-changed-ways'),
      'Long hall, between Main entrance and Cafe (Ground): now called “Main hall”',
    );
    expect(renamed.getByTestId('wayfinding-publish-walked').query()).toBeNull();
    await renamed.unmount();

    const gone = await publishOf(({ connectors }) => connectors.features.splice(0, 1));
    await expect.element(gone.getByTestId('wayfinding-publish-gone-ways')).toBeVisible();
    await expect
      .element(gone.getByRole('checkbox', { name: /has walked the ways this publish changes/ }))
      .toBeEnabled();
  });

  it('is a warning also when a way only goes or a room only goes or is redrawn', async () => {
    const isWarning = (screen: Awaited<ReturnType<typeof openMap>>, list: string) =>
      screen
        .getByTestId(list)
        .element()
        .closest('.tx-banner')
        ?.classList.contains('tx-banner--warn');
    const lift = await publishOf(({ connectors }) => connectors.features.splice(0, 1));
    expect(isWarning(lift, 'wayfinding-publish-gone-ways')).toBe(true);
    await lift.unmount();
    const turned = await publishOf(
      ({ paths }) => (paths.features[1]!.properties['oneway'] = 'all'),
    );
    expect(isWarning(turned, 'wayfinding-publish-changed-ways')).toBe(true);
    await turned.unmount();

    for (const [change, list] of [
      [(room: Record<string, unknown>) => (room['audience'] = 'hidden'), 'gone-areas'],
      [(room: Record<string, unknown>) => (room['kind'] = 'shop'), 'redrawn-areas'],
    ] as const) {
      const next = withRoom(inventedMap(), 'Store') as unknown as HallMap;
      change(next.areas.features[0]!.properties);
      serve();
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        Promise.resolve(id === DRAFT.id ? next : withRoom(inventedMap(), 'Store')),
      );
      const screen = await openMap('admin');
      await screen.getByTestId('wayfinding-version-publish').click();
      await expect.element(screen.getByTestId(`wayfinding-publish-${list}`)).toBeVisible();
      expect(isWarning(screen, `wayfinding-publish-${list}`)).toBe(true);
      await screen.unmount();
    }
  });

  it('takes both ticks back when what visitors see now is read again and fails again', async () => {
    serve();
    const next = inventedHall();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      id === DRAFT.id ? Promise.resolve(next) : Promise.reject(new Error('No answer.')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const walked = screen.getByTestId('wayfinding-publish-walked');
    const confirm = screen.getByTestId('wayfinding-publish-confirm');
    await walked.click();
    await confirm.click();
    await expect.element(confirm).toBeChecked();
    let fail: (reason: Error) => void = () => undefined;
    api.getWayfindingVersionDocument.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = reject)),
    );
    await screen.getByRole('button', { name: 'Try again' }).first().click();
    // Nothing to answer yet: the window is still reading.
    await expect.element(walked).toBeDisabled();
    fail(new Error('No answer.'));
    await expect.element(walked).toBeEnabled();
    await expect.element(walked).not.toBeChecked();
    await expect.element(confirm).not.toBeChecked();
  });

  it('warns of a draft older than what visitors see, and of no other version', async () => {
    const OLDER = 'This draft is older than the version visitors see now';
    const newer = { ...PUBLISHED, importedAt: '2026-12-20T01:00:00.000Z' };
    serve(MAP, [newer, DRAFT]);
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    await expect.element(screen.getByText(OLDER)).toBeVisible();
    // After the heading that takes the focus: whoever reads on from there comes to it.
    const heading = screen.getByRole('heading', { name: 'What visitors will see' });
    await expect.element(heading).toHaveFocus();
    expect(
      heading.element().compareDocumentPosition(screen.getByText(OLDER).element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    await screen.unmount();
    serve();
    const usual = await openMap('admin');
    await usual.getByTestId('wayfinding-version-publish').click();
    await expect.element(usual.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    expect(usual.getByText(OLDER).query()).toBeNull();
    await usual.unmount();
    // An earlier version that is published again is older on purpose, and its title says so.
    serve(MAP, [newer, { ...DRAFT, status: 'earlier', publishedAt: '2026-12-10T01:00:00.000Z' }]);
    const again = await openMap('admin');
    await again.getByTestId('wayfinding-version-publish-again').click();
    await expect.element(again.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
    expect(again.getByText(OLDER).query()).toBeNull();
  });

  it('says at an import how many paths have no reference, hidden ones too, and nothing when all have one', async () => {
    serve(MAP, [PUBLISHED]);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-import').click();
    const dialog = screen.getByTestId('wayfinding-import-dialog');
    const field = dialog.getByTestId('wayfinding-import-file');
    await userEvent.upload(field, mapFile(inventedMap()));
    await shows(
      dialog.getByTestId('wayfinding-import-result'),
      '2 paths in this file have no reference (“ref”). After the import they cannot be closed, and a later version cannot say that they are the same paths. Give each a “ref” in the file and choose it again, or import it as it is.',
    );
    await expect
      .element(dialog.getByTestId('wayfinding-import-result'))
      .not.toMatchTextContent('here');
    const named = inventedHall() as unknown as {
      paths: { features: { properties: Record<string, unknown> }[] };
    };
    named.paths.features[2]!.properties['ref'] = 'middle';
    await userEvent.upload(field, mapFile(named, 'hall.json'));
    await shows(dialog.getByTestId('wayfinding-import-files'), 'hall.json');
    await expect.element(dialog.getByTestId('wayfinding-import-summary')).toBeVisible();
    expect(dialog.getByText(/have no reference/).query()).toBeNull();
  });

  it('T24: says a public room that gets another name', async () => {
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(withRoom(inventedMap(), id === DRAFT.id ? 'Cash office' : 'Store')),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(publish, 'No place becomes public that visitors do not see now');
    await shows(publish, '1 room or other area that visitors see now gets another name or level:');
    await shows(
      publish.getByTestId('wayfinding-publish-relabelled-areas'),
      '“Store” (Ground) → “Cash office” (Ground)',
    );
  });

  /** `document` as the place editor or a list saves it with these changes: rooms follow. */
  const saved = (document: unknown, edits: readonly WayfindingPlaceEdit[]) => {
    const result = applyWayfindingPlaceEdits(checkForEditing(document).checked, edits);
    if (!result.ok) throw new Error(JSON.stringify(result.refusals));
    return JSON.parse(JSON.stringify(result.checked.map)) as unknown;
  };

  it.each([
    { edit: 'name', ref: 'kiosk', to: 'Cash office' },
    { edit: 'audience', ref: 'kiosk', to: 'hidden' },
  ] as const)(
    'T24: names no room as left behind once it followed its place ($edit)',
    async (edit) => {
      const now = withRoom(inventedMap(), 'Visitor kiosk');
      const next = saved(now, [edit]);
      serve();
      api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
        Promise.resolve(id === DRAFT.id ? next : now),
      );
      const screen = await openMap('admin');
      await screen.getByTestId('wayfinding-version-publish').click();
      const publish = screen.getByTestId('wayfinding-publish-dialog');
      await shows(publish, 'No place becomes public that visitors do not see now');
      if (edit.edit === 'name') {
        // The room's new name is a change visitors get, and is said as one.
        await shows(
          publish.getByTestId('wayfinding-publish-relabelled-areas'),
          '“Visitor kiosk” (Ground) → “Cash office” (Ground)',
        );
      }
      await expect.element(publish.getByTestId('wayfinding-publish-confirm')).toBeEnabled();
      expect(publish.getByTestId('wayfinding-publish-rooms').query()).toBeNull();
      expect(publish.getByText(/Rooms that do not follow their places/).query()).toBeNull();
    },
  );

  it('T24: names the room that is shown again with its place as becoming public', async () => {
    const now = saved(withRoom(inventedMap(), 'Visitor kiosk'), [
      { edit: 'audience', ref: 'kiosk', to: 'hidden' },
    ]);
    const next = saved(now, [{ edit: 'audience', ref: 'kiosk', to: 'public' }]);
    serve();
    api.getWayfindingVersionDocument.mockImplementation((_map: string, id: string) =>
      Promise.resolve(id === DRAFT.id ? next : now),
    );
    const screen = await openMap('admin');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await shows(publish.getByTestId('wayfinding-publish-added'), 'Visitor kiosk');
    await shows(publish, '1 room or other area becomes public that visitors do not see now:');
    await shows(publish.getByTestId('wayfinding-publish-added-areas'), '“Visitor kiosk” (Ground)');
    expect(publish.getByTestId('wayfinding-publish-rooms').query()).toBeNull();
  });

  it('opens the place editor from the versions, for a role that may change the map', async () => {
    serve();
    const editor = await openMap('editor');
    await expect
      .element(editor.getByTestId('wayfinding-edit-places'))
      .toHaveAttribute('href', `/apps/wayfinding/${MAP.id}/places`);
    await editor.unmount();
    const viewer = await openMap('viewer');
    await expect.element(viewer.getByTestId('wayfinding-map-refresh')).toBeVisible();
    expect(viewer.getByTestId('wayfinding-edit-places').query()).toBeNull();
  });

  it('offers the places as a spreadsheet to who may change maps, and the update only while they can', async () => {
    serve();
    const editor = await openMap('editor');
    await expect.element(editor.getByTestId('wayfinding-place-list-download')).toBeVisible();
    await expect.element(editor.getByTestId('wayfinding-place-list-open')).toBeVisible();
    await editor.unmount();
    // Switched off: the download is a read, as a version's download is.
    const off = await openMap('owner', false);
    await expect.element(off.getByTestId('wayfinding-place-list-download')).toBeVisible();
    expect(off.getByTestId('wayfinding-place-list-open').query()).toBeNull();
    await off.unmount();
    // The file holds hidden places: not for a Viewer.
    const viewer = await openMap('viewer');
    await expect.element(viewer.getByTestId('wayfinding-map-refresh')).toBeVisible();
    expect(viewer.getByText('Places as a spreadsheet').query()).toBeNull();
    expect(viewer.getByTestId('wayfinding-place-list-download').query()).toBeNull();
  });

  it('offers a new link the places visitors see on the published version, read from the server', async () => {
    serve();
    const screen = await openMap('editor');
    await screen.getByTestId('wayfinding-make-link').click();
    const start = screen.getByTestId('wayfinding-link-dialog').getByTestId('wayfinding-link-start');
    await expect.element(start).toBeEnabled();
    expect(
      [...(start.element() as HTMLSelectElement).options].map((option) => option.value),
    ).toEqual(['', 'front-gate', 'kiosk']);
    expect(api.getWayfindingVersionDocument).toHaveBeenCalledWith(
      MAP.id,
      PUBLISHED.id,
      expect.anything(),
    );
  });

  it('says the published places could not be read, not that nothing is published (L3)', async () => {
    serve();
    api.getWayfindingVersionDocument.mockRejectedValue(new Error('offline'));
    const screen = await openMap('editor');
    await screen.getByTestId('wayfinding-make-link').click();
    const dialog = screen.getByTestId('wayfinding-link-dialog');
    await shows(dialog, 'they are loading or could not be read');
    await expect.element(dialog.getByTestId('wayfinding-link-start')).toBeDisabled();
  });

  it('never reads a document for a Viewer, who may not see hidden features', async () => {
    serve();
    const screen = await openMap('viewer');
    await expect.element(screen.getByText('Main entrance sign')).toBeVisible();
    expect(api.getWayfindingVersionDocument).not.toHaveBeenCalled();
  });

  it('after 409 stale loads the map again and says what changed', async () => {
    serve();
    api.publishWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'Another version was published or withdrawn after this page was loaded.',
        requestId: 'req_2',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await publish.getByTestId('wayfinding-publish-confirm').click();
    // Meanwhile someone withdrew the map.
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    api.listWayfindingVersions.mockResolvedValue([DRAFT, { ...PUBLISHED, status: 'earlier' }]);
    await publish.getByTestId('wayfinding-publish-submit').click();
    // The dialog closes, and the page, read again, says what changed.
    await expect.element(publish).not.toBeVisible();
    await expect
      .element(screen.getByTestId('wayfinding-changed'))
      .toHaveTextContent('The map was withdrawn meanwhile: visitors see nothing now.');
    // The member publishes after all: what was said of the map before is no longer so.
    api.publishWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: DRAFT.id });
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: DRAFT.id });
    await screen.getByTestId('wayfinding-version-publish').first().click();
    // Nothing is published now, so every way is new to visitors.
    await publish.getByTestId('wayfinding-publish-walked').click();
    await publish.getByTestId('wayfinding-publish-confirm').click();
    await publish.getByTestId('wayfinding-publish-submit').click();
    await expect.element(publish).not.toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-changed')).not.toBeInTheDocument();
  });

  it('takes the note away when a publish whose answer was lost is found done', async () => {
    serve();
    api.publishWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'Another version was published or withdrawn after this page was loaded.',
        requestId: 'req_2',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await publish.getByTestId('wayfinding-publish-confirm').click();
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    api.listWayfindingVersions.mockResolvedValue([DRAFT, { ...PUBLISHED, status: 'earlier' }]);
    await publish.getByTestId('wayfinding-publish-submit').click();
    await expect
      .element(screen.getByTestId('wayfinding-changed'))
      .toHaveTextContent('The map was withdrawn meanwhile: visitors see nothing now.');
    // The member publishes after all, the answer is lost, and the map read again shows it done.
    api.publishWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 0,
        code: 'network_error',
        message: 'The server could not be reached.',
        requestId: null,
        fromApi: false,
      }),
    );
    await screen.getByTestId('wayfinding-version-publish').first().click();
    // Nothing is published now, so every way is new to visitors.
    await publish.getByTestId('wayfinding-publish-walked').click();
    await publish.getByTestId('wayfinding-publish-confirm').click();
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: DRAFT.id });
    api.listWayfindingVersions.mockResolvedValue([
      { ...DRAFT, status: 'published', publishedAt: '2026-12-24T03:00:00.000Z' },
      { ...PUBLISHED, status: 'earlier' },
    ]);
    await publish.getByTestId('wayfinding-publish-submit').click();
    await expect.element(publish).not.toBeVisible();
    await expect.element(screen.getByTestId('wayfinding-changed')).not.toBeInTheDocument();
  });

  it('says at once that the map changed when the reload after 409 stale fails, and not again at a later read', async () => {
    serve();
    api.publishWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'Another version was published or withdrawn after this page was loaded.',
        requestId: 'req_3',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await publish.getByTestId('wayfinding-publish-confirm').click();
    // The read the refusal asks for fails.
    api.getWayfindingMap.mockRejectedValueOnce(new Error('offline'));
    await publish.getByTestId('wayfinding-publish-submit').click();
    await expect.element(publish).not.toBeVisible();
    // The member is told why nothing was published now, beside the failed read.
    const note = screen.getByTestId('wayfinding-changed');
    await expect
      .element(note)
      .toHaveTextContent(
        'Another publish or a withdrawal came first. Check what visitors see now before you go on.',
      );
    await expect.element(screen.getByText('The map could not be refreshed')).toBeVisible();
    // Dismissed, it does not come back when a later read succeeds.
    await screen.getByRole('button', { name: 'Dismiss' }).click();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect
      .element(screen.getByText('The map could not be refreshed'))
      .not.toBeInTheDocument();
    await expect.element(note).not.toBeInTheDocument();
  });

  it('names, by their labels, the links whose starting place the version would hide', async () => {
    serve();
    api.publishWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'conflict',
        message: 'Some links start at a place visitors would not see on this version.',
        details: [
          {
            path: 'links',
            message: `The link ${SIGN.id} starts at a place this version does not show.`,
          },
        ],
        requestId: 'req_3',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-publish').click();
    const publish = screen.getByTestId('wayfinding-publish-dialog');
    await publish.getByTestId('wayfinding-publish-confirm').click();
    await publish.getByTestId('wayfinding-publish-submit').click();
    await shows(publish.getByTestId('wayfinding-publish-stranded'), 'Main entrance sign');
  });
});

describe('links, withdraw and delete', () => {
  it('[B27.6] makes a link and shows its address, its code drawn here and the host under it', async () => {
    serve();
    const made = wayfindingLink(3, { label: 'Gate 3 sign' });
    api.createWayfindingLink.mockResolvedValue(made);
    const screen = await openMap('editor');
    await screen.getByTestId('wayfinding-make-link').click();
    const dialog = screen.getByTestId('wayfinding-link-dialog');
    await dialog.getByTestId('wayfinding-link-label').fill('Gate 3 sign');
    await dialog.getByTestId('wayfinding-link-submit').click();
    expect(api.createWayfindingLink).toHaveBeenCalledWith(MAP.id, {
      label: 'Gate 3 sign',
      startRef: null,
    });
    const code = screen.getByTestId('wayfinding-code-dialog');
    await expect
      .element(code.getByTestId('wayfinding-code-address'))
      .toHaveTextContent(made.address ?? '');
    // A code element takes no label, so the address and its copy button are a named group.
    await shows(code.getByRole('group', { name: 'Address' }), made.address ?? '');
    await expect
      .element(code.getByTestId('wayfinding-code-host'))
      .toHaveTextContent('map.example.test');
    // Drawn as SVG in the page: no image is fetched for it.
    await expect.element(code.getByTestId('wayfinding-code-qr')).toBeVisible();
    expect(code.element().querySelector('img')).toBeNull();
    expect(
      code.getByTestId('wayfinding-code-qr').element().querySelector('path')?.getAttribute('d'),
    ).toMatch(/^M\d/);

    // The print sheet: the title, the code and the host, alone in print.
    const print = vi.fn();
    vi.stubGlobal('print', print);
    await code.getByTestId('wayfinding-code-print').click();
    await expect.poll(() => print.mock.calls.length).toBe(1);
    const sheet = document.querySelector('[data-testid="wayfinding-print-sheet"]');
    expect(sheet?.parentElement).toBe(document.body);
    expect(sheet?.textContent).toContain(MAP.publicTitle);
    expect(sheet?.textContent).toContain('map.example.test');
    window.dispatchEvent(new Event('afterprint'));
    await expect
      .poll(() => document.querySelector('[data-testid="wayfinding-print-sheet"]'))
      .toBeNull();
  });

  it('revokes a link after saying it is for good', async () => {
    serve();
    api.revokeWayfindingLink.mockResolvedValue({ ...SIGN, revokedAt: '2026-12-19T06:00:00.000Z' });
    const screen = await openMap('editor');
    await screen.getByRole('button', { name: 'Actions for Main entrance sign' }).click();
    await screen.getByRole('menuitem', { name: 'Revoke' }).click();
    const dialog = screen.getByTestId('wayfinding-revoke-dialog');
    await shows(dialog, 'stops opening the map at once');
    await dialog.getByTestId('wayfinding-revoke-dialog-confirm').click();
    expect(api.revokeWayfindingLink).toHaveBeenCalledWith(SIGN.id);
  });

  it('withdraws the version the page shows as published', async () => {
    serve();
    api.withdrawWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-withdraw').click();
    await screen.getByTestId('wayfinding-withdraw-dialog-confirm').click();
    expect(api.withdrawWayfindingMap).toHaveBeenCalledWith(MAP.id, PUBLISHED.id);
  });

  it('after a withdrawal refused as stale loads the map again and says what changed (L4)', async () => {
    serve();
    api.withdrawWayfindingMap.mockRejectedValue(
      new ApiRequestError({
        status: 409,
        code: 'stale',
        message: 'Another version was published or withdrawn after this page was loaded.',
        requestId: 'req_3',
        fromApi: true,
      }),
    );
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-version-withdraw').click();
    // Meanwhile someone withdrew the map.
    api.getWayfindingMap.mockResolvedValue({ ...MAP, publishedVersionId: null });
    api.listWayfindingVersions.mockResolvedValue([DRAFT, { ...PUBLISHED, status: 'earlier' }]);
    await screen.getByTestId('wayfinding-withdraw-dialog-confirm').click();
    await expect.element(screen.getByTestId('wayfinding-withdraw-dialog')).not.toBeVisible();
    await expect
      .element(screen.getByTestId('wayfinding-changed'))
      .toHaveTextContent('The map was withdrawn meanwhile: visitors see nothing now.');
  });

  it('deletes a map only after saying it is permanent and that every printed code stops for good', async () => {
    serve();
    api.deleteWayfindingMap.mockResolvedValue(undefined);
    const screen = await openMap('owner');
    await screen.getByTestId('wayfinding-delete').click();
    const dialog = screen.getByTestId('wayfinding-delete-dialog');
    await shows(dialog, 'Deleting a map is permanent: it cannot be undone.');
    await shows(
      dialog.getByTestId('wayfinding-delete-codes'),
      'Every printed code of this map stops working for good, the codes of its 1 active link included.',
    );
    await dialog.getByTestId('wayfinding-delete-dialog-confirm').click();
    expect(api.deleteWayfindingMap).toHaveBeenCalledWith(MAP.id);
    await expect.element(screen.getByText('Elsewhere')).toBeVisible();
  });
});

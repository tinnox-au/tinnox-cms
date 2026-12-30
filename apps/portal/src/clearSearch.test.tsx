/**
 * Focus after "Clear search" or "Clear filters" in the empty state of a list or picker (WCAG
 * 2.4.3): the button goes with the empty state, so it puts focus in the list's search field. Each
 * page is opened in the real application frame, each picker in its dialog; a file of
 * apps/portal/src that offers such a button and has no case here fails the first test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { api, apiClient } from './api/index.ts';
import { open, openPage } from './appFrame.test-support.tsx';
import {
  DIALOG_SCANS,
  display,
  Host,
  playlist,
  PUSH_PLAN,
  type DialogScan,
} from './dialogScans.test-support.tsx';
import { PushDialog } from './features/push/PushDialog.tsx';
import { ListSection } from './features/styleguide/ListSection.tsx';
import { ID } from './lib/mediaLibrary.test-support.ts';
import { wizardPath } from './lib/screenWizard.ts';
import { serveOrganisation } from './pageScans.test-support.tsx';
import type { PagePath } from './routes.manifest.ts';
import { sessionFor } from './session/session.test-support.tsx';
import './styles/index.css';

// Every endpoint is a mock that serveOrganisation gives an answer (see pages.a11y.test.tsx).
vi.mock('./api/index.ts', () => {
  const endpoints = new Map<string | symbol, ReturnType<typeof vi.fn>>();
  const noUnsubscribe = () => () => undefined;
  return {
    api: new Proxy(
      {},
      {
        get: (_target, name) => {
          let endpoint = endpoints.get(name);
          if (endpoint === undefined) {
            endpoint = vi.fn();
            endpoints.set(name, endpoint);
          }
          return endpoint;
        },
      },
    ),
    apiClient: { loadSession: vi.fn(), clearSession: vi.fn() },
    onUnauthenticated: noUnsubscribe,
    onForbidden: noUnsubscribe,
    onLicenceRefused: noUnsubscribe,
    onSessionChanged: noUnsubscribe,
  };
});

type Screen = Awaited<ReturnType<typeof render>>;

interface ClearCase {
  /** The file that renders the button, from apps/portal/src. */
  readonly file: string;
  readonly show: () => Promise<Screen>;
  /** The search field's test id. */
  readonly search: string;
  /** The button's words. Default "Clear search". */
  readonly button?: string;
}

const routed = (path: PagePath) => () => openPage(path);

/** A dialog as its accessibility scan opens it (dialogScans.test-support.tsx), by the scan's name. */
const dialog = (file: keyof typeof DIALOG_SCANS, name: string) => async () => {
  const scan = ((DIALOG_SCANS[file]?.scans ?? []) as readonly DialogScan[]).find(
    (one) => one.name === name,
  );
  if (scan === undefined) throw new Error(`no scan named ${name}`);
  scan.serve?.();
  const screen = await render(scan.element());
  await scan.act?.(screen);
  if (scan.ready !== undefined) await expect.element(scan.ready(screen)).toBeVisible();
  return screen;
};

const MANY = Array.from({ length: 12 }, (_, i) => i + 1);
/** Enough screens for the push dialog to have a search. */
const LONG_PLAN = PUSH_PLAN.items
  .slice(0, 1)
  .flatMap((item) =>
    MANY.map((n) => ({ ...item, display: { id: ID(n), name: `Lobby ${String(n)}` } })),
  );

const CASES: readonly ClearCase[] = [
  {
    file: 'features/settings/TagsPage.tsx',
    show: routed('/settings/tags'),
    search: 'settings-tags-search',
  },
  {
    file: 'features/playlists/PlaylistsPage.tsx',
    show: routed('/playlists'),
    search: 'playlists-search',
  },
  {
    file: 'features/playlists/editor/LibraryCard.tsx',
    show: routed('/playlists/:id'),
    search: 'playlist-editor-library-search',
    button: 'Clear filters',
  },
  {
    file: 'features/schedules/SchedulesPage.tsx',
    show: routed('/schedules'),
    search: 'schedules-search',
  },
  {
    file: 'features/webPages/WebPagesPage.tsx',
    show: routed('/media/web-pages'),
    search: 'web-pages-search',
  },
  {
    file: 'features/apps/AppsPage.tsx',
    show: routed('/apps'),
    search: 'apps-search',
    button: 'Clear filters',
  },
  { file: 'features/audit/AuditPage.tsx', show: routed('/audit'), search: 'audit-search' },
  { file: 'features/users/UsersPage.tsx', show: routed('/users'), search: 'users-search' },
  {
    file: 'features/displays/list/ScreensList.tsx',
    show: routed('/screens'),
    search: 'screens-search',
    button: 'Clear filters',
  },
  {
    file: 'features/displays/wizard/ContentStep.tsx',
    show: () => {
      // The step is for a screen with nothing assigned, and has a search only over a long list.
      vi.mocked(api.getDisplay).mockResolvedValue(display(3, { player: null }));
      vi.mocked(api.listPlaylists).mockResolvedValue(MANY.map((n) => playlist(n)));
      return open(wizardPath(ID(3), 'content'));
    },
    search: 'screen-wizard-playlist-search',
  },
  {
    file: 'features/media/library/MediaLibrary.tsx',
    show: routed('/media'),
    search: 'media-library-search',
    button: 'Clear filters',
  },
  {
    file: 'features/reports/PlaybackReportPage.tsx',
    show: routed('/reports/playback'),
    search: 'playback-search',
  },
  {
    file: 'features/shared/ScreenPickerDialog.tsx',
    show: dialog('features/shared/ScreenPickerDialog.tsx', 'screen picker dialog'),
    search: 'shared-screen-picker-search',
    button: 'Clear filters',
  },
  {
    file: 'features/shared/PlaylistPickerDialog.tsx',
    show: dialog('features/shared/PlaylistPickerDialog.tsx', 'playlist picker dialog'),
    search: 'shared-playlist-picker-search',
  },
  {
    file: 'features/shared/LibraryPickerDialog.tsx',
    show: dialog('features/shared/LibraryPickerDialog.tsx', 'schedule picker dialog'),
    search: 'shared-schedule-picker-search',
  },
  {
    file: 'features/emergency/SendEmergencyDialog.tsx',
    show: dialog(
      'features/emergency/SendEmergencyDialog.tsx',
      'send emergency message dialog, choosing screens',
    ),
    search: 'emergency-send-search',
    button: 'Clear filters',
  },
  {
    file: 'features/push/PushDialog.tsx',
    show: () =>
      render(
        <Host>
          <PushDialog
            open
            onClose={() => undefined}
            plan={{ ...PUSH_PLAN, items: LONG_PLAN }}
            planLoadedAt={Date.now()}
            planError={null}
            reload={() => Promise.resolve()}
          />
        </Host>,
      ),
    search: 'push-search',
  },
  {
    file: 'features/styleguide/ListSection.tsx',
    show: () =>
      render(
        <Host>
          <ListSection />
        </Host>,
      ),
    search: 'styleguide-list-search',
    button: 'Clear filters',
  },
];

/** The files that offer the button and have their test elsewhere. */
const TESTED_ELSEWHERE = [
  // The layouts list: card CMS-161, with its test in LayoutsPage.test.tsx.
  'features/layouts/LayoutsPage.tsx',
];

const SOURCES = import.meta.glob<string>('./features/**/*.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
});

beforeEach(() => {
  serveOrganisation();
  vi.mocked(apiClient.loadSession).mockResolvedValue(
    sessionFor('owner', {
      features: {
        webPages: true,
        wayfinding: true,
        directory: true,
        manifestV8: true,
        manifestV9: false,
      },
    }),
  );
});

afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

describe('Clear search in an empty list puts focus in the search field', () => {
  it('has a case for every file that offers the button', () => {
    const files = Object.entries(SOURCES)
      .filter(
        ([path, text]) =>
          !/\.test(-support)?\.tsx$/.test(path) && /\bClear (search|filters)\b/.test(text),
      )
      .map(([path]) => path.replace(/^\.\//, ''));
    expect([...CASES.map((one) => one.file), ...TESTED_ELSEWHERE].sort()).toEqual(files.sort());
  });

  for (const { file, show, search: testId, button = 'Clear search' } of CASES) {
    it(file, async () => {
      const screen = await show();
      const search = screen.getByTestId(testId);
      await search.fill('zzzz');
      // By its text: the search field's own × is also named "Clear search".
      const clear = screen.getByText(button, { exact: true });
      await clear.click();
      await expect.element(clear).not.toBeInTheDocument();
      await expect.element(search).toHaveValue('');
      await expect.element(search).toHaveFocus();
    });
  }

  it('Audit log: "Clear filters", over the list and in the empty state', async () => {
    const screen = await open('/audit?result=failure');
    const search = screen.getByTestId('audit-search');
    await screen.getByTestId('audit-filter-clear').click();
    await expect.element(screen.getByTestId('audit-filter-clear')).not.toBeInTheDocument();
    await expect.element(search).toHaveFocus();
    await cleanup();

    vi.mocked(api.listAudit).mockResolvedValue({ items: [], nextBefore: null });
    const empty = await open('/audit?result=failure');
    const clear = empty.getByText('Clear filters').nth(1);
    await clear.click();
    await expect.element(empty.getByTestId('audit-filter-clear')).not.toBeInTheDocument();
    await expect.element(empty.getByTestId('audit-search')).toHaveFocus();
  });
});

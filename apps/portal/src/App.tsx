import { Fragment, lazy, Suspense, type ReactElement } from 'react';
import {
  createBrowserRouter,
  Navigate,
  RouterProvider,
  useLocation,
  useParams,
  type RouteObject,
} from 'react-router-dom';
import {
  ROUTE_MANIFEST,
  type PagePath,
  type RouteEntry,
  type RoutePath,
} from './routes.manifest.ts';
import { bindMarkerRouter } from './lib/urlMarker.ts';
import { AuthenticatedProvider } from './session/AuthenticatedSession.tsx';
import { SessionProvider, useSessionState } from './session/SessionContext.tsx';
import { AppShell } from './shell/AppShell.tsx';
import { HOME_PATH, screensPathFor } from './shell/nav.ts';
import { NotFoundPage } from './shell/NotFoundPage.tsx';
import { RequirePermission } from './shell/RequirePermission.tsx';
import { loginHref } from './lib/loginHref.ts';
import {
  LoadingScreen,
  RouteError,
  RouteLoading,
  SessionCheckingScreen,
  SessionErrorScreen,
  SignInScreen,
  StandaloneErrorBoundary,
} from './shell/Screens.tsx';

/**
 * A page loaded on first visit, so each feature is its own bundle. The page modules export
 * named components (see the table in src/ui/README.md, "Shell"); `render` picks the component
 * and gives it its props.
 */
interface LazyPage {
  readonly load: () => Promise<ReactElement>;
}

function lazyPage<M>(load: () => Promise<M>, render: (module: M) => ReactElement): LazyPage {
  return { load: async () => render(await load()) };
}

/** A route rendered at once: the redirects and the "page not found" page. */
interface EagerElement {
  readonly element: ReactElement;
}

const dashboard = () => import('./features/dashboard/DashboardPage.tsx');
const mediaLibrary = () => import('./features/media/MediaLibraryPage.tsx');
const mediaDetail = () => import('./features/media/MediaDetailPage.tsx');
const appsPage = () => import('./features/apps/AppsPage.tsx');
const appEditor = () => import('./features/apps/AppEditorPage.tsx');
const playlists = () => import('./features/playlists/PlaylistsPage.tsx');
const playlistEditor = () => import('./features/playlists/PlaylistEditorPage.tsx');
const schedulesPage = () => import('./features/schedules/SchedulesPage.tsx');
const scheduleEditor = () => import('./features/schedules/ScheduleEditorPage.tsx');
const layoutsPage = () => import('./features/layouts/LayoutsPage.tsx');
const layoutEditor = () => import('./features/layouts/LayoutEditorPage.tsx');
const displays = () => import('./features/displays/DisplaysPage.tsx');
const displayWizard = () => import('./features/displays/DisplayWizardPage.tsx');
const displayDetail = () => import('./features/displays/DisplayDetailPage.tsx');
const settings = () => import('./features/settings/SettingsPage.tsx');
const tags = () => import('./features/settings/TagsPage.tsx');
const alerts = () => import('./features/settings/AlertsPage.tsx');
const audit = () => import('./features/audit/AuditPage.tsx');
const emergency = () => import('./features/emergency/EmergencyPage.tsx');
const users = () => import('./features/users/UsersPage.tsx');
const playbackReport = () => import('./features/reports/PlaybackReportPage.tsx');
const licence = () => import('./features/licence/LicencePage.tsx');
const planned = () => import('./features/planned/PlannedPage.tsx');
const webPages = () => import('./features/webPages/WebPagesPage.tsx');
const wayfindingMaps = () => import('./features/wayfinding/WayfindingMapsPage.tsx');
const wayfindingMap = () => import('./features/wayfinding/WayfindingMapPage.tsx');
const wayfindingPlaces = () => import('./features/wayfinding/WayfindingPlacesPage.tsx');

/**
 * Mounts a detail page afresh for each object. React Router keeps a route's element mounted
 * when only its `:id` changes (Back and Forward, a link from one playlist or screen to
 * another), and `useLoad` deliberately keeps the data it has while it fetches again. Without
 * the key the page would show the previous object under the new address until the new one
 * arrived, and keep showing it, flagged as a failed refresh, when the new id does not exist.
 * The key starts the page in its loading state instead, so a missing object reaches the
 * page's own "not found" state.
 */
function PerObject({ children }: { readonly children: ReactElement }) {
  const { id = '' } = useParams();
  return <Fragment key={id}>{children}</Fragment>;
}

/** The M0 edit address. The canvas form is now a tab of the screen's page. */
function ScreenEditRedirect() {
  const { id = '' } = useParams();
  return <Navigate to={`/screens/${encodeURIComponent(id)}?tab=canvas`} replace />;
}

/**
 * The M0 addresses under `/displays`. An operator sees "screen" everywhere (decision P2-03),
 * so the pages live under `/screens`; an old link or bookmark lands on the same page there,
 * with its query and fragment kept.
 */
function OldDisplaysRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={{ pathname: screensPathFor(pathname), search, hash }} replace />;
}

/**
 * What each address of routes.manifest.ts renders. Keyed by `RoutePath`, so the router has an
 * element for every manifest entry and none without one; the manifest holds the order, the
 * guards and which pages are per object. A redirect takes only an `EagerElement`, so a lazily
 * loaded page cannot hide under `kind: 'redirect'` and escape the page scans that `PagePath`
 * demands; a page may be eager too, as "page not found" is.
 */
const ELEMENTS = {
  '/': { element: <Navigate to={HOME_PATH} replace /> },
  '/dashboard': lazyPage(dashboard, (m) => <m.DashboardPage />),

  '/media': lazyPage(mediaLibrary, (m) => <m.MediaLibraryPage kind="all" />),
  '/media/images': lazyPage(mediaLibrary, (m) => <m.MediaLibraryPage kind="image" />),
  '/media/videos': lazyPage(mediaLibrary, (m) => <m.MediaLibraryPage kind="video" />),
  '/media/audio': lazyPage(planned, (m) => <m.PlannedPage section="audio" />),
  '/media/documents': lazyPage(mediaLibrary, (m) => <m.MediaLibraryPage kind="document" />),
  '/media/web-pages': lazyPage(webPages, (m) => <m.WebPagesPage />),
  '/media/:id': lazyPage(mediaDetail, (m) => <m.MediaDetailPage />),

  '/apps': lazyPage(appsPage, (m) => <m.AppsPage />),
  '/apps/wayfinding': lazyPage(wayfindingMaps, (m) => <m.WayfindingMapsPage />),
  '/apps/wayfinding/:id': lazyPage(wayfindingMap, (m) => <m.WayfindingMapPage />),
  '/apps/wayfinding/:id/places': lazyPage(wayfindingPlaces, (m) => <m.WayfindingPlacesPage />),
  '/apps/:id': lazyPage(appEditor, (m) => <m.AppEditorPage />),
  '/layouts': lazyPage(layoutsPage, (m) => <m.LayoutsPage />),
  '/layouts/:id': lazyPage(layoutEditor, (m) => <m.LayoutEditorPage />),
  '/users': lazyPage(users, (m) => <m.UsersPage />),

  '/playlists': lazyPage(playlists, (m) => <m.PlaylistsPage />),
  '/playlists/:id': lazyPage(playlistEditor, (m) => <m.PlaylistEditorPage />),

  '/schedules': lazyPage(schedulesPage, (m) => <m.SchedulesPage />),
  '/schedules/:id': lazyPage(scheduleEditor, (m) => <m.ScheduleEditorPage />),

  '/screens': lazyPage(displays, (m) => <m.DisplaysPage />),
  '/screens/new': lazyPage(displayWizard, (m) => <m.DisplayWizardPage />),
  '/screens/:id': lazyPage(displayDetail, (m) => <m.DisplayDetailPage />),
  '/screens/:id/edit': { element: <ScreenEditRedirect /> },
  '/displays/*': { element: <OldDisplaysRedirect /> },

  '/settings': lazyPage(settings, (m) => <m.SettingsPage />),
  '/settings/tags': lazyPage(tags, (m) => <m.TagsPage />),
  '/settings/alerts': lazyPage(alerts, (m) => <m.AlertsPage />),
  '/audit': lazyPage(audit, (m) => <m.AuditPage />),
  '/emergency': lazyPage(emergency, (m) => <m.EmergencyPage />),
  '/reports/playback': lazyPage(playbackReport, (m) => <m.PlaybackReportPage />),
  '/licence': lazyPage(licence, (m) => <m.LicencePage />),

  '/*': { element: <NotFoundPage /> },
} satisfies { [P in RoutePath]: P extends PagePath ? LazyPage | EagerElement : EagerElement };

/** The element of `entry` inside the guard and the per-object key its manifest entry asks for. */
function framed(entry: RouteEntry, element: ReactElement): ReactElement {
  const guarded =
    entry.permission === undefined ? (
      element
    ) : (
      <RequirePermission permission={entry.permission}>{element}</RequirePermission>
    );
  return entry.idFrom === undefined ? guarded : <PerObject>{guarded}</PerObject>;
}

/** The router's child route for a manifest entry: `/` is the index route. */
function childRoute(entry: (typeof ROUTE_MANIFEST)[number]): RouteObject {
  const source: LazyPage | EagerElement = ELEMENTS[entry.path];
  const where = entry.path === '/' ? { index: true as const } : { path: entry.path.slice(1) };
  if ('element' in source) return { ...where, element: framed(entry, source.element) };
  return {
    ...where,
    hydrateFallbackElement: <RouteLoading />,
    lazy: async () => ({ element: framed(entry, await source.load()) }),
  };
}

/**
 * The route table of docs/portal-v2/stage-a.md, section 1, built from routes.manifest.ts.
 * Exported for shell/RequirePermission.test.tsx, which renders the guarded routes from here.
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteError />,
    children: ROUTE_MANIFEST.map(childRoute),
  },
];

const router = createBrowserRouter(routes);
// A one-time marker (?state=signed_out, ?authError=, the fragment of a confirmation link) is
// removed from the address through this router, so its own copy of the location, the Back button
// and the leave guard stay one state with the address bar (UTX-05).
bindMarkerRouter(router);

function Gate() {
  const { state, retry } = useSessionState();
  if (state.status === 'loading') return <SessionCheckingScreen />;
  if (state.status === 'error') return <SessionErrorScreen error={state.error} onRetry={retry} />;
  if (state.status === 'anonymous') {
    return (
      <SignInScreen
        reason={state.reason}
        authError={state.authError}
        loginHref={loginHref(window.location.pathname, state.authError)}
      />
    );
  }
  return (
    <AuthenticatedProvider session={state.session}>
      <RouterProvider router={router} />
    </AuthenticatedProvider>
  );
}

/**
 * The component gallery (docs/portal-v2/stage-a.md, route `/styleguide`). Development builds
 * only: in a production build the condition is the constant `false`, so the dynamic import
 * and everything behind it are dropped from the bundle. It is shown without a session, so it
 * stays outside the session gate and the application's router.
 */
const StyleguidePage = import.meta.env.DEV
  ? lazy(() => import('./features/styleguide/StyleguidePage.tsx'))
  : null;

const STYLEGUIDE_PATH = /^\/styleguide\/?$/;

/** Opened from a confirmation e-mail by someone with no session: outside the session gate. */
const AlertConfirmPage = lazy(async () => ({
  default: (await import('./features/alerts/AlertConfirmPage.tsx')).AlertConfirmPage,
}));

const ALERT_CONFIRM_PATH = /^\/alerts\/confirm\/?$/;

/** As the alert confirmation: a licence contact opens it from its confirmation e-mail. */
const LicenceConfirmPage = lazy(async () => ({
  default: (await import('./features/licence/LicenceConfirmPage.tsx')).LicenceConfirmPage,
}));

const LICENCE_CONFIRM_PATH = /^\/licence\/confirm\/?$/;

export function App() {
  if (StyleguidePage !== null && STYLEGUIDE_PATH.test(window.location.pathname)) {
    return (
      <Suspense fallback={null}>
        <StyleguidePage />
      </Suspense>
    );
  }
  if (ALERT_CONFIRM_PATH.test(window.location.pathname)) {
    return (
      <StandaloneErrorBoundary>
        <Suspense fallback={<LoadingScreen />}>
          <AlertConfirmPage />
        </Suspense>
      </StandaloneErrorBoundary>
    );
  }
  if (LICENCE_CONFIRM_PATH.test(window.location.pathname)) {
    return (
      <StandaloneErrorBoundary>
        <Suspense fallback={<LoadingScreen />}>
          <LicenceConfirmPage />
        </Suspense>
      </StandaloneErrorBoundary>
    );
  }
  return (
    <SessionProvider>
      <Gate />
    </SessionProvider>
  );
}

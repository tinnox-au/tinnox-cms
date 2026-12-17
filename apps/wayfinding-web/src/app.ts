import type { WayfindingMap } from '@tinnox/contracts';
import { findingText, loadProblemText, type LoadProblem } from './core/findings.ts';
import {
  INITIAL_SESSION,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
  type SessionView,
} from './core/session.ts';
import type { PositionWatch } from './platform/geolocation.ts';
import type { MapLoad } from './platform/map-source.ts';
import type { ScreenWakeLock } from './platform/wake-lock.ts';
import { el, requireElement, setLine } from './ui/dom.ts';
import type { MapView } from './ui/map-view.ts';

// The page: wires the DOM, the position, the wake lock and the map to the session reducer, and
// draws its view. Every decision is in src/core/session.ts.

export interface AppDependencies {
  readonly loadMap: () => Promise<MapLoad>;
  readonly positionWatch: PositionWatch;
  readonly wakeLock: ScreenWakeLock;
  /** Null when the map cannot be drawn (no WebGL); the page works without it. */
  readonly createMapView: (container: HTMLElement, map: WayfindingMap) => MapView | null;
  readonly clock: () => number;
}

const TICK_MS = 1000;

function findingList(lines: readonly string[]): HTMLOListElement {
  return el(
    'ol',
    { className: 'finding-list' },
    lines.map((line) => el('li', { text: line })),
  );
}

export function startApp(deps: AppDependencies): void {
  const statusPanel = requireElement('status-panel', HTMLElement);
  const status = requireElement('status', HTMLParagraphElement);
  const statusDetail = requireElement('status-detail', HTMLParagraphElement);
  const routeLength = requireElement('route-length', HTMLParagraphElement);
  const positionAlert = requireElement('position-alert', HTMLParagraphElement);
  const positionDetail = requireElement('position-detail', HTMLParagraphElement);
  const wakeNote = requireElement('wake-note', HTMLParagraphElement);
  const locate = requireElement('locate', HTMLButtonElement);
  const recentre = requireElement('recentre', HTMLButtonElement);
  const destinations = requireElement('destinations', HTMLElement);
  const groups = requireElement('destination-groups', HTMLDivElement);
  const mapPanel = requireElement('map-panel', HTMLElement);
  const mapContainer = requireElement('map', HTMLDivElement);
  const mapMessage = requireElement('map-message', HTMLParagraphElement);
  const problems = requireElement('problems', HTMLElement);
  const problemIntro = requireElement('problem-intro', HTMLParagraphElement);
  const problemList = requireElement('problem-list', HTMLDivElement);
  const warnings = requireElement('warnings', HTMLDetailsElement);
  const warningSummary = requireElement('warning-summary', HTMLElement);
  const warningList = requireElement('warning-list', HTMLDivElement);

  let state: SessionState = INITIAL_SESSION;
  let mapView: MapView | null = null;
  let stopWatch: (() => void) | null = null;
  let drawnState: SessionState | null = null;
  let drawnStale: boolean | null = null;
  let fittedFor: string | null = null;
  const destinationButtons = new Map<string, HTMLButtonElement>();

  const render = () => {
    const view: SessionView = viewSession(state, deps.clock());
    setLine(status, view.status);
    setLine(statusDetail, view.statusDetail);
    setLine(routeLength, view.routeLength);
    setLine(positionAlert, view.positionAlert);
    setLine(positionDetail, view.positionDetail);
    setLine(wakeNote, view.wakeLockNote);
    positionAlert.classList.toggle('is-warning', view.positionAlert !== null);
    for (const [name, button] of destinationButtons) {
      button.setAttribute('aria-pressed', String(name === view.destinationName));
    }
    // The map is drawn again only when something it shows has changed, not on every tick.
    const stale = view.marker?.stale ?? null;
    if (mapView !== null && (drawnState !== state || drawnStale !== stale)) {
      mapView.show(view);
      drawnState = state;
      drawnStale = stale;
      // Fit the route once for each destination and each kind of start (kiosk, then position).
      const fitKey =
        state.plan.kind === 'route' ? `${view.destinationName ?? ''}|${state.plan.from}` : null;
      if (fitKey !== null && fitKey !== fittedFor) mapView.recentre(view);
      fittedFor = fitKey ?? fittedFor;
    }
  };

  const dispatch = (event: SessionEvent) => {
    state = reduceSession(state, event);
    render();
  };

  const watchPosition = () => {
    stopWatch?.();
    dispatch({ type: 'tracking_requested' });
    stopWatch = deps.positionWatch.start(
      (fix) => dispatch({ type: 'fix_received', fix }),
      (reason) => dispatch({ type: 'position_failed', reason }),
    );
    deps.wakeLock.request((wake) => dispatch({ type: 'wake_lock_changed', state: wake }));
  };

  // Called straight from the tap: Safari asks for location permission only in a user gesture.
  locate.addEventListener('click', watchPosition);
  recentre.addEventListener('click', () => mapView?.recentre(viewSession(state, deps.clock())));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || state.tracking !== 'on') return;
    // The browser drops the wake lock, and may pause the watch, while the page is hidden.
    watchPosition();
  });

  window.setInterval(render, TICK_MS);

  const showProblems = (intro: string, lines: readonly string[]) => {
    dispatch({ type: 'map_failed' });
    problemIntro.textContent = intro;
    problemList.replaceChildren(findingList(lines));
    problems.hidden = false;
    destinations.hidden = true;
    mapPanel.hidden = true;
    locate.disabled = true;
    recentre.disabled = true;
  };

  const showWarnings = (lines: readonly string[]) => {
    if (lines.length === 0) return;
    warningSummary.textContent = `${lines.length} warning${lines.length === 1 ? '' : 's'} about the map files`;
    warningList.replaceChildren(findingList(lines));
    warnings.hidden = false;
  };

  const showDestinations = () => {
    const site = state.site;
    if (site === null) return;
    groups.replaceChildren(
      ...site.destinations.map((group) => {
        const list = el(
          'ul',
          { className: 'destination-list' },
          group.places.map((place) => {
            const name = place.properties.name;
            const button = el('button', { className: 'destination', text: name });
            button.type = 'button';
            button.setAttribute('aria-pressed', 'false');
            button.addEventListener('click', () => {
              dispatch({ type: 'destination_chosen', name });
              // The status and the map under it, in view; the list is below the map. A jump, not
              // a smooth scroll: nothing moves for a reader who asked for reduced motion.
              statusPanel.scrollIntoView({ block: 'start' });
            });
            destinationButtons.set(name, button);
            return el('li', {}, [button]);
          }),
        );
        return el('section', { className: 'destination-group' }, [
          el('h3', { text: group.heading }),
          list,
        ]);
      }),
    );
  };

  const onLoaded = (load: MapLoad) => {
    if (load.kind === 'unreadable') {
      showProblems(
        'The map files could not be read, so there is no map to show.',
        load.problems.map((problem: LoadProblem) => loadProblemText(problem)),
      );
      return;
    }
    const { result } = load;
    showWarnings(result.warnings.map(findingText));
    if (result.map === null) {
      showProblems(
        `The map files have ${result.faults.length} fault${result.faults.length === 1 ? '' : 's'}. Fix each one in QGIS, export again, and reload this page.`,
        result.faults.map(findingText),
      );
      return;
    }
    dispatch({ type: 'map_loaded', map: result.map });
    showDestinations();
    mapView = deps.createMapView(mapContainer, result.map);
    if (mapView === null) {
      mapContainer.hidden = true;
      setLine(
        mapMessage,
        'The map cannot be drawn on this phone (WebGL is not available). Choosing a destination, the route length and your position still work.',
      );
      recentre.disabled = true;
    }
    render();
  };

  render();
  deps.loadMap().then(onLoaded, (error: unknown) => {
    console.warn('The map could not be loaded', error);
    showProblems('The map could not be loaded.', [
      error instanceof Error ? error.message : 'Unknown error',
    ]);
  });
}

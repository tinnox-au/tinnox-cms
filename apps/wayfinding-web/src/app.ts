import type { CheckedWayfindingMap } from '@tinnox/domain';
import { loadProblemText, type LoadProblem } from './core/findings.ts';
import {
  INITIAL_SESSION,
  parseHeightText,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
  type SessionView,
  type TravelMode,
} from './core/session.ts';
import { checkSite } from './core/site.ts';
import { stepsSignature } from './core/steps.ts';
import type { PositionWatch } from './platform/geolocation.ts';
import type { MapLoad } from './platform/map-source.ts';
import type { ScreenWakeLock } from './platform/wake-lock.ts';
import { el, partNodes, requireElement, setLine, setParts } from './ui/dom.ts';
import type { MapView } from './ui/map-view.ts';
import { placePicker, type PlacePicker } from './ui/place-picker.ts';

// The page: wires the DOM, the position, the wake lock and the map to the session reducer, and
// draws its view. Every decision is in src/core/session.ts.

export interface AppDependencies {
  readonly loadMap: () => Promise<MapLoad>;
  readonly positionWatch: PositionWatch;
  readonly wakeLock: ScreenWakeLock;
  /** Null when the map cannot be drawn (no WebGL); the page works without it. */
  readonly createMapView: (container: HTMLElement, map: CheckedWayfindingMap) => MapView | null;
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

const MODES: readonly TravelMode[] = ['walk', 'step_free', 'vehicle'];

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
  const choosePanel = requireElement('choose-panel', HTMLElement);
  const startHost = requireElement('start-picker', HTMLDivElement);
  const destinationHost = requireElement('destination-picker', HTMLDivElement);
  const mode = requireElement('mode', HTMLFieldSetElement);
  const heightField = requireElement('height-field', HTMLDivElement);
  const height = requireElement('height', HTMLInputElement);
  const mapPanel = requireElement('map-panel', HTMLElement);
  const levelPicker = requireElement('level-picker', HTMLDivElement);
  const levelButtons = requireElement('level-buttons', HTMLDivElement);
  const levelShown = requireElement('level-shown', HTMLParagraphElement);
  const levelNotes = requireElement('level-notes', HTMLDivElement);
  const mapContainer = requireElement('map', HTMLDivElement);
  const mapMessage = requireElement('map-message', HTMLParagraphElement);
  const stepsPanel = requireElement('steps-panel', HTMLElement);
  const stepList = requireElement('steps', HTMLOListElement);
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
  let startPicker: PlacePicker | null = null;
  let destinationPicker: PlacePicker | null = null;
  const pickerSignatures = new Map<PlacePicker, string>();
  const levelButtonByRef = new Map<string, HTMLButtonElement>();
  let stepSignature: string | null = null;
  let stepButtons: HTMLButtonElement[] = [];
  let noteSignature = '';
  let levelSignature = '';

  const dispatch = (event: SessionEvent) => {
    state = reduceSession(state, event);
    render();
  };

  const updatePicker = (picker: PlacePicker | null, view: SessionView, kind: 'start' | 'to') => {
    if (picker === null) return;
    const chosenRef = kind === 'start' ? view.startRef : view.destinationRef;
    const chosenName = kind === 'start' ? view.startName : view.destinationName;
    const extraChosen = kind === 'start' && state.start?.kind === 'gps';
    const signature = JSON.stringify([chosenRef, chosenName, extraChosen]);
    if (pickerSignatures.get(picker) === signature) return;
    pickerSignatures.set(picker, signature);
    picker.update({ chosenRef, chosenName, extraChosen });
  };

  const renderLevel = (view: SessionView) => {
    for (const [ref, button] of levelButtonByRef) {
      button.setAttribute('aria-pressed', String(ref === view.shownLevelRef));
    }
    const level = state.site?.levels.find((entry) => entry.ref === view.shownLevelRef);
    const signature = level === undefined ? '' : `${level.label}|${level.shortName}`;
    if (signature !== levelSignature) {
      levelSignature = signature;
      if (level === undefined) {
        setLine(levelShown, null);
      } else {
        levelShown.replaceChildren(
          document.createTextNode('Showing: '),
          el('span', { className: 'name', text: level.label }),
          document.createTextNode(' ('),
          el('span', { className: 'name', text: level.shortName }),
          document.createTextNode(')'),
        );
        levelShown.hidden = false;
      }
    }
    const notes = JSON.stringify(view.levelNotes);
    if (notes !== noteSignature) {
      noteSignature = notes;
      levelNotes.replaceChildren(
        ...view.levelNotes.map((parts) => el('p', { className: 'level-note' }, partNodes(parts))),
      );
    }
  };

  const selectStep = (index: number) => {
    dispatch({ type: 'step_selected', index });
    mapView?.focusStep(viewSession(state, deps.clock()));
    // The map, in view (nearest: no move when it already is). A jump, not a smooth scroll.
    mapPanel.scrollIntoView({ block: 'nearest' });
  };

  const renderSteps = (view: SessionView) => {
    stepsPanel.hidden = view.steps.length === 0;
    const signature = stepsSignature(view.steps);
    if (signature !== stepSignature) {
      stepSignature = signature;
      const focused = stepButtons.findIndex((button) => button === document.activeElement);
      stepButtons = view.steps.map((step, index) => {
        const meta = [
          document.createTextNode('On '),
          el('span', { className: 'name', text: step.levelLabel }),
          ...(step.toLevelLabel === null
            ? []
            : [
                document.createTextNode(', to '),
                el('span', { className: 'name', text: step.toLevelLabel }),
              ]),
        ];
        const button = el('button', { className: 'step-button' }, [
          // The sentence from its parts: our words as text, each name in its own element.
          el('span', { className: 'step-text' }, partNodes(step.parts)),
          el('span', { className: 'step-meta' }, meta),
          ...(step.needsMap
            ? [
                el('span', {
                  className: 'step-needs-map',
                  text: 'This step cannot say which way to go: look at the map.',
                }),
              ]
            : []),
        ]);
        button.type = 'button';
        button.addEventListener('click', () => selectStep(index));
        return button;
      });
      stepList.replaceChildren(
        ...stepButtons.map((button) => el('li', { className: 'step' }, [button])),
      );
      if (focused >= 0) stepButtons[Math.min(focused, stepButtons.length - 1)]?.focus();
    }
    view.steps.forEach((step, index) => {
      const button = stepButtons[index];
      if (button === undefined) return;
      button.setAttribute('aria-pressed', String(step.selected));
      button.parentElement?.classList.toggle('is-selected', step.selected);
    });
  };

  const render = () => {
    const view: SessionView = viewSession(state, deps.clock());
    setParts(status, view.statusParts);
    setParts(statusDetail, view.statusDetailParts);
    setLine(routeLength, view.routeLength);
    setLine(positionAlert, view.positionAlert);
    setLine(positionDetail, view.positionDetail);
    setLine(wakeNote, view.wakeLockNote);
    positionAlert.classList.toggle('is-warning', view.positionAlert !== null);
    // The way of travelling follows the state: a map of roads alone opens on the vehicle.
    for (const radio of mode.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
      const wanted = radio.value === state.mode;
      if (radio.checked !== wanted) radio.checked = wanted;
    }
    heightField.hidden = state.mode !== 'vehicle';
    updatePicker(startPicker, view, 'start');
    updatePicker(destinationPicker, view, 'to');
    renderLevel(view);
    renderSteps(view);
    // The map is drawn again only when something it shows has changed, not on every tick.
    const stale = view.marker?.stale ?? null;
    if (mapView !== null && (drawnState !== state || drawnStale !== stale)) {
      mapView.show(view);
      drawnState = state;
      drawnStale = stale;
      // Fit the route once for each new route (a start, a destination, a way of travelling).
      if (state.routeKey !== null && state.routeKey !== fittedFor) mapView.recentre(view);
      fittedFor = state.routeKey ?? fittedFor;
    }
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

  mode.addEventListener('change', () => {
    const chosen = mode.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value;
    const next = MODES.find((candidate) => candidate === chosen);
    if (next === undefined) return;
    dispatch({ type: 'mode_chosen', mode: next });
  });
  // The height is asked once and kept for the visit; it is read from the field as it is typed.
  height.addEventListener('input', () => {
    dispatch({ type: 'height_set', heightM: parseHeightText(height.value) });
  });

  window.setInterval(render, TICK_MS);

  const showProblems = (intro: string, lines: readonly string[]) => {
    dispatch({ type: 'map_failed' });
    problemIntro.textContent = intro;
    problemList.replaceChildren(findingList(lines));
    problems.hidden = false;
    choosePanel.hidden = true;
    mapPanel.hidden = true;
    stepsPanel.hidden = true;
    locate.disabled = true;
    recentre.disabled = true;
  };

  const showWarnings = (lines: readonly string[]) => {
    if (lines.length === 0) return;
    warningSummary.textContent = `${lines.length} warning${lines.length === 1 ? '' : 's'} about the map`;
    warningList.replaceChildren(findingList(lines));
    warnings.hidden = false;
  };

  const showChoices = () => {
    const site = state.site;
    if (site === null) return;
    startPicker = placePicker({
      id: 'start',
      heading: 'Where are you?',
      places: site.places,
      onChoose: (ref) => {
        dispatch({ type: 'start_chosen', start: { kind: 'place', ref } });
        if (state.destinationRef !== null) statusPanel.scrollIntoView({ block: 'start' });
      },
      ...(site.levels.some((level) => level.outdoor)
        ? {
            extra: {
              label: 'Use my position (GPS)',
              note: 'GPS works outdoors only. Your position stays on this phone.',
              // From the tap, as "Show my position" is: Safari asks only in a user gesture.
              onChoose: () => {
                dispatch({ type: 'start_chosen', start: { kind: 'gps' } });
                watchPosition();
                if (state.destinationRef !== null) statusPanel.scrollIntoView({ block: 'start' });
              },
            },
          }
        : {}),
    });
    destinationPicker = placePicker({
      id: 'destination',
      heading: 'Where are you going?',
      places: site.destinations,
      onChoose: (ref) => {
        dispatch({ type: 'destination_chosen', ref });
        // The status and the map under it, in view; the choices are below. A jump, not a smooth
        // scroll: nothing moves for a reader who asked for reduced motion.
        statusPanel.scrollIntoView({ block: 'start' });
      },
    });
    startHost.replaceChildren(startPicker.element);
    destinationHost.replaceChildren(destinationPicker.element);
    // The level picker: every level by name, the short name as a hint.
    levelButtonByRef.clear();
    levelButtons.replaceChildren(
      ...site.levels.map((level) => {
        const button = el('button', { className: 'level' }, [
          el('span', { className: 'level-name', text: level.label }),
          el('span', { className: 'level-hint', text: level.shortName }),
        ]);
        button.type = 'button';
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => dispatch({ type: 'level_shown', ref: level.ref }));
        levelButtonByRef.set(level.ref, button);
        return button;
      }),
    );
    levelPicker.hidden = site.levels.length < 2;
  };

  const onLoaded = (load: MapLoad) => {
    if (load.kind === 'unreadable') {
      showProblems(
        'The map files could not be read, so there is no map to show.',
        load.problems.map((problem: LoadProblem) => loadProblemText(problem)),
      );
      return;
    }
    const checked = checkSite(load.files);
    showWarnings(checked.warnings);
    if (!checked.ok) {
      showProblems(
        `The map has ${checked.faults.length} fault${checked.faults.length === 1 ? '' : 's'}. Fix each one, export again, and reload this page.`,
        checked.faults,
      );
      return;
    }
    dispatch({ type: 'map_loaded', checked: checked.checked });
    showChoices();
    mapView = deps.createMapView(mapContainer, checked.checked);
    if (mapView === null) {
      mapContainer.hidden = true;
      setLine(
        mapMessage,
        'The map cannot be drawn on this phone (WebGL is not available). Choosing places, the steps and your position still work.',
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

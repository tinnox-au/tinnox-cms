import { wayfindingLinkAddress, type WayfindingNearestKind } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { closureNote } from './core/closures.ts';
import { deepLinkEvents, routeToShare } from './core/deep-link.ts';
import { loadProblemText, type LoadProblem } from './core/findings.ts';
import type { DeepLink } from './core/fragment.ts';
import { PAGE_MESSAGES, type PageMessageKey } from './core/page-messages.ts';
import { createReader, NEEDS_MAP } from './core/read-aloud.ts';
import {
  destinationAsked,
  INITIAL_SESSION,
  heightFault,
  parseHeightText,
  placeOf,
  reduceSession,
  shareNote,
  viewSession,
  type SessionEvent,
  type SessionState,
  type SessionView,
  type TravelMode,
} from './core/session.ts';
import { pickerGroups, placeDetail } from './core/places.ts';
import { checkSite } from './core/site.ts';
import { DEVELOPER_TEXT } from './developer-text.ts';
import { stepsSignature } from './core/steps.ts';
import type { PositionWatch } from './platform/geolocation.ts';
import type { LinkLoad, PageLoad } from './platform/page-source.ts';
import type { ShareResult } from './platform/share.ts';
import type { Speech } from './platform/speech.ts';
import type { ScreenWakeLock } from './platform/wake-lock.ts';
import { el, partNodes, requireElement, setLine, setParts } from './ui/dom.ts';
import { icon } from './ui/icons.ts';
import type { MapView } from './ui/map-view.ts';
import { placePicker, type PlacePicker } from './ui/place-picker.ts';

// The page: wires the DOM, the position, the wake lock and the map to the session reducer, and
// draws its view. The decisions are in src/core.

export interface AppDependencies {
  /** The page's map: through the link, or (development and preview) from files. */
  readonly loadPage: () => Promise<PageLoad>;
  /** What the address fragment asked for; applied once a link's map is shown. */
  readonly link: DeepLink;
  /** The page's own host, shown under the title: it is where the visitor can see they are. */
  readonly host: string;
  /** The page's own origin, which the address of a shared route begins with. */
  readonly origin: string;
  /**
   * True in `vite dev` and the files build only (src/developer-text.ts): then, and only then, the
   * page shows what the checker and the open said. A visitor's page shows a fixed sentence.
   */
  readonly development: boolean;
  readonly positionWatch: PositionWatch;
  readonly wakeLock: ScreenWakeLock;
  readonly speech: Speech | null;
  /** Null when the map cannot be drawn (no WebGL); the page works without it, as when it throws. */
  readonly createMapView: (
    container: HTMLElement,
    map: CheckedWayfindingMap,
    onPlaceTapped: (ref: string) => void,
    /**
     * `logos`: whether the logos the map names can be had, as files beside it. `onFailed` is
     * called when a map that was made turns out not to draw: the page then goes on without it.
     */
    options: { readonly logos: boolean; readonly onFailed: () => void },
  ) => MapView | null;
  readonly clock: () => number;
  /** Loads the page again from its address, as it is now. */
  readonly restart: () => void;
  /** Passes an address on; called straight from the tap (platform/share.ts). */
  readonly share: (address: string) => Promise<ShareResult>;
}

const TICK_MS = 1000;

/** Two taps within this long, and this near each other on the screen, are one double tap. */
const DOUBLE_TAP_MS = 500;
const DOUBLE_TAP_PX = 48;

/**
 * Once the page has its new layout, move only the list, leaving the page and focus alone. The
 * building's heading comes with the button when both fit: two buildings may each have a "G".
 */
function revealLevel(list: HTMLElement, button: HTMLButtonElement): void {
  requestAnimationFrame(() => {
    const frame = list.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    const groupTop = button.closest('.level-group')?.getBoundingClientRect().top ?? row.top;
    const top = row.bottom - groupTop <= frame.height ? groupTop : row.top;
    if (top < frame.top) list.scrollTop -= Math.ceil(frame.top - top);
    else if (row.bottom > frame.bottom) list.scrollTop += Math.ceil(row.bottom - frame.bottom);
  });
}

/** Said while the phone reports no network and there is a map: all it needs is in the page. */
const OFFLINE =
  'Your phone has no internet connection. This page still works, but do not reload it. Paths closed since you opened it may not be shown.';

function findingList(lines: readonly string[]): HTMLOListElement {
  return el(
    'ol',
    { className: 'finding-list' },
    lines.map((line) => el('li', { text: line })),
  );
}

const MODES: readonly TravelMode[] = ['walk', 'step_free', 'vehicle'];

/** Which picker the sheet shows, or none (the route). */
type Picking = 'start' | 'destination' | 'stop';

/**
 * The picker on show: the one the person opened, else the destination's while none is asked for,
 * so a visitor who has not chosen yet finds the search and the categories at once.
 */
function pickerShown(opened: Picking | null, state: SessionState): Picking | null {
  return opened ?? (destinationAsked(state) ? null : 'destination');
}

export function startApp(deps: AppDependencies): void {
  // The address changed under an open page (another code opened in the same tab, a pasted link):
  // the page starts again with it, so it never shows one link's map under another's address.
  window.addEventListener('hashchange', () => {
    reader.stop();
    deps.restart();
  });
  const masthead = requireElement('masthead', HTMLElement);
  const pageTitle = requireElement('page-title', HTMLHeadingElement);
  const pageHost = requireElement('page-host', HTMLParagraphElement);
  const about = requireElement('about', HTMLDetailsElement);
  const closureNoteLine = requireElement('closure-note', HTMLParagraphElement);
  const offlineNote = requireElement('offline-note', HTMLParagraphElement);
  const offlineTag = requireElement('offline-tag', HTMLParagraphElement);
  const safety = requireElement('safety', HTMLParagraphElement);
  const trip = requireElement('trip', HTMLElement);
  const startField = requireElement('start-field', HTMLButtonElement);
  const startName = requireElement('start-name', HTMLSpanElement);
  const startDetail = requireElement('start-detail', HTMLSpanElement);
  const destinationField = requireElement('destination-field', HTMLButtonElement);
  const destinationName = requireElement('destination-name', HTMLSpanElement);
  const destinationDetail = requireElement('destination-detail', HTMLSpanElement);
  const swap = requireElement('swap', HTMLButtonElement);
  const swapIcon = requireElement('swap-icon', HTMLSpanElement);
  const statusPanel = requireElement('status-panel', HTMLElement);
  const status = requireElement('status', HTMLParagraphElement);
  const statusDetail = requireElement('status-detail', HTMLParagraphElement);
  const emergencyCall = requireElement('emergency-call', HTMLParagraphElement);
  const emergencyDial = requireElement('emergency-dial', HTMLAnchorElement);
  const slowNote = requireElement('slow-note', HTMLParagraphElement);
  const routeSummary = requireElement('route-summary', HTMLParagraphElement);
  const summaryDistance = requireElement('summary-distance', HTMLSpanElement);
  const summaryDetail = requireElement('summary-detail', HTMLSpanElement);
  const share = requireElement('share', HTMLButtonElement);
  const shareNoteLine = requireElement('share-note', HTMLParagraphElement);
  const readAloud = requireElement('read-aloud', HTMLButtonElement);
  const readNote = requireElement('read-note', HTMLParagraphElement);
  const summaryWithSteps = requireElement('summary-with-steps', HTMLParagraphElement);
  const summaryPace = requireElement('summary-pace', HTMLParagraphElement);
  const positionAlert = requireElement('position-alert', HTMLParagraphElement);
  const positionDetail = requireElement('position-detail', HTMLParagraphElement);
  const positionNear = requireElement('position-near', HTMLParagraphElement);
  const wakeNote = requireElement('wake-note', HTMLParagraphElement);
  const locate = requireElement('locate', HTMLButtonElement);
  const recentre = requireElement('recentre', HTMLButtonElement);
  const choosePanel = requireElement('choose-panel', HTMLElement);
  const startHost = requireElement('start-picker', HTMLDivElement);
  const destinationHost = requireElement('destination-picker', HTMLDivElement);
  const stopHost = requireElement('stop-picker', HTMLDivElement);
  const addStop = requireElement('add-stop', HTMLButtonElement);
  const nextStop = requireElement('next-stop', HTMLButtonElement);
  const stopNote = requireElement('stop-note', HTMLParagraphElement);
  const stopMessage = requireElement('stop-message', HTMLParagraphElement);
  const stops = requireElement('stops', HTMLOListElement);
  const mode = requireElement('mode', HTMLFieldSetElement);
  const heightField = requireElement('height-field', HTMLDivElement);
  const height = requireElement('height', HTMLInputElement);
  const heightError = requireElement('height-error', HTMLParagraphElement);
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
  let stopPicker: PlacePicker | null = null;
  let stopSignature = '';
  let announcedEdit: SessionView['stopEdit'] = null;
  const removeButtons = new Map<string, HTMLButtonElement>();
  const pickerSignatures = new Map<PlacePicker, string>();
  const levelButtonByRef = new Map<string, HTMLButtonElement>();
  let opened: Picking | null = null;
  let stepSignature: string | null = null;
  let stepButtons: HTMLButtonElement[] = [];
  let noteSignature = '';
  /** What came of sharing, and the address it was of: another route takes the sentence away. */
  let shared: { readonly address: string; readonly note: string | null } | null = null;
  /** True from a press on "Share this route" until the browser has answered it. */
  let sharing = false;
  let levelSignature = '';
  /** The server's clock less the phone's, once a link is open: closures end at the server's time. */
  let clockOffsetMs = 0;
  const closureNow = () => deps.clock() + clockOffsetMs;

  const linkAddress =
    deps.link.token === null ? null : wayfindingLinkAddress(deps.origin, deps.link.token);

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

  /** The start and the destination in the card at the top, and whether they can swap. */
  const renderTrip = (view: SessionView) => {
    const startPlace = placeOf(state.site, view.startRef);
    const destination = placeOf(state.site, view.destinationRef);
    setLine(startName, view.startName ?? 'Choose where you are');
    startField.classList.toggle('is-empty', view.startName === null);
    setLine(
      startDetail,
      startPlace !== null
        ? placeDetail(startPlace)
        : state.start?.kind === 'gps'
          ? 'GPS, outdoors only'
          : null,
    );
    setLine(destinationName, view.destinationName ?? 'Choose where you are going');
    destinationField.classList.toggle('is-empty', view.destinationName === null);
    setLine(destinationDetail, destination === null ? null : placeDetail(destination));
    swap.disabled = !view.canSwap;
  };

  for (const host of [startHost, destinationHost, stopHost]) {
    host.addEventListener('focusin', () => document.body.classList.add('is-in-picker'));
  }

  /** The places a press on the map can choose: any as the start, no kiosk as the destination. */
  const tellChoosable = () => {
    const ends = new Set(state.site?.destinations.map(({ ref }) => ref));
    const start = pickerShown(opened, state) === 'start';
    mapView?.setChoosable((ref) => start || ends.has(ref));
  };

  const afterEditButton = () => {
    const ref = state.stopEdit?.focusRemove;
    return ref ? (removeButtons.get(ref) ?? addStop) : addStop;
  };

  const renderStops = (view: SessionView) => {
    addStop.hidden = !view.canAddStop;
    nextStop.hidden = !view.canAdvance;
    setLine(stopNote, view.stopNote);
    // Announce each edit once. Different places can have the same name, hence the same words.
    if (announcedEdit !== view.stopEdit) {
      announcedEdit = view.stopEdit;
      stopMessage.className = announcedEdit?.announceOnly ? 'visually-hidden' : 'stop-message';
      stopMessage.hidden = announcedEdit === null;
      stopMessage.replaceChildren(...partNodes(announcedEdit?.message ?? []));
    }
    // A fix or a tick must not replace a button that has the focus.
    const signature = JSON.stringify(view.stops);
    if (signature === stopSignature) return;
    stopSignature = signature;
    stops.hidden = view.stops.length === 0;
    removeButtons.clear();
    stops.replaceChildren(
      ...view.stops.map((stop, index) => {
        const name = el('bdi', { className: 'stop-name', text: stop.name });
        name.id = `stop-name-${index}`;
        const remove = el('button', { className: 'stop-button', text: 'Remove' });
        remove.type = 'button';
        remove.id = `remove-stop-${index}`;
        remove.setAttribute('aria-labelledby', `${remove.id} ${name.id}`);
        // Two stops can have one name: the level, and what is near, tells them apart.
        const place = placeOf(state.site, stop.ref);
        const detail = el('span', {
          className: 'trip-detail',
          text: place === null ? '' : placeDetail(place),
        });
        detail.id = `stop-detail-${index}`;
        remove.setAttribute('aria-describedby', detail.id);
        remove.addEventListener('click', () => {
          dispatch({ type: 'stop_removed', ref: stop.ref });
          afterEditButton().focus();
        });
        removeButtons.set(stop.ref, remove);
        const label = el('span', {}, [name, detail]);
        if (stop.current)
          label.append(el('span', { className: 'stop-current', text: 'Current stop' }));
        return el('li', {}, [el('div', { className: 'stop-row' }, [label, remove])]);
      }),
    );
  };

  /**
   * "Where are you?", while there is a destination and no start: it comes back once the stop's
   * picker, which took its place, is closed, so that a tap on the map answers it.
   */
  const stillAsked = () => (destinationAsked(state) && state.start === null ? 'start' : null);

  let pickerBefore: Picking | null = null;
  /** The sheet: a picker, or the route's summary and steps. */
  const renderSheet = (view: SessionView) => {
    // A swap with no start can take away the destination while this picker is open.
    if (opened === 'stop' && !view.canAddStop) opened = null;
    const shown = state.site === null ? null : pickerShown(opened, state);
    startHost.hidden = shown !== 'start';
    destinationHost.hidden = shown !== 'destination';
    stopHost.hidden = shown !== 'stop';
    addStop.setAttribute('aria-expanded', String(shown === 'stop'));
    startField.setAttribute('aria-expanded', String(shown === 'start'));
    destinationField.setAttribute('aria-expanded', String(shown === 'destination'));
    startPicker?.setClosable(true);
    destinationPicker?.setClosable(destinationAsked(state));
    document.body.classList.toggle('is-choosing', shown !== null);
    // Another picker, or none: nobody has been in it yet.
    if (shown !== pickerBefore) {
      document.body.classList.remove('is-in-picker');
      tellChoosable();
    }
    pickerBefore = shown;
    renderStops(view);
    stepsPanel.hidden = shown !== null || view.steps.length === 0;
    reader.update(state, view.steps, shown !== null);
    const summary = view.summary;
    routeSummary.hidden = summary === null;
    summaryPace.hidden = summary === null;
    setLine(summaryWithSteps, view.withSteps);
    const address = routeToShare(linkAddress, state);
    share.hidden = address === null;
    setLine(shareNoteLine, shared !== null && shared.address === address ? shared.note : null);
    if (summary !== null) {
      if (summaryDistance.textContent !== summary.distance) {
        summaryDistance.textContent = summary.distance;
      }
      const detail = summary.stepFree === true ? `${summary.time} · no steps` : summary.time;
      if (summaryDetail.textContent !== detail) summaryDetail.textContent = detail;
      setLine(summaryPace, `Times are for ${summary.pace}.`);
    }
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

  const selectStep = (index: number, byPointer: boolean) => {
    dispatch({ type: 'step_selected', index });
    mapView?.focusStep(viewSession(state, deps.clock()));
    // The map, in view (nearest: no move when it already is). A jump, not a smooth scroll. Not for
    // a keyboard: the step has the focus, and would leave the screen.
    if (byPointer) mapPanel.scrollIntoView({ block: 'nearest' });
  };

  const renderSteps = (view: SessionView) => {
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
          el('span', { className: `step-icon step-icon--${step.icon}` }, [icon(step.icon)]),
          el('span', { className: 'step-body' }, [
            // The sentence from its parts: our words as text, each name in its own element.
            el('span', { className: 'step-text' }, partNodes(step.parts)),
            el('span', { className: 'step-meta' }, meta),
            ...(step.needsMap
              ? [
                  el('span', {
                    className: 'step-needs-map',
                    text: NEEDS_MAP,
                  }),
                ]
              : []),
          ]),
        ]);
        button.type = 'button';
        // A click that a key made counts no presses.
        button.addEventListener('click', ({ detail }) => selectStep(index, detail > 0));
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
    const view: SessionView = viewSession(state, deps.clock(), mapView !== null);
    setParts(status, view.statusParts);
    setParts(statusDetail, view.statusDetailParts);
    setLine(emergencyCall, view.emergencyCall);
    emergencyDial.hidden = view.emergencyCall === null;
    // The stylesheet's line for a script that never started: not once there is a map, or none.
    slowNote.hidden = state.site !== null || state.mapFailed;
    setLine(positionAlert, view.positionAlert);
    setLine(positionDetail, view.positionDetail);
    setParts(positionNear, view.positionNear);
    setLine(wakeNote, view.wakeLockNote);
    setLine(
      closureNoteLine,
      state.site === null ? null : closureNote(state.closures, closureNow(), state.site.graph),
    );
    // Read with every drawing, so at each tick: it needs no listener of its own.
    const offline = state.site !== null && !navigator.onLine;
    setLine(offlineNote, offline ? OFFLINE : null);
    offlineTag.hidden = !offline;
    positionAlert.classList.toggle('is-warning', view.positionAlert !== null);
    // The way of travelling follows the state: a map of roads alone opens on the vehicle.
    for (const radio of mode.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
      const wanted = radio.value === state.mode;
      if (radio.checked !== wanted) radio.checked = wanted;
    }
    heightField.hidden = state.mode !== 'vehicle';
    setLine(heightError, view.heightError);
    if (view.heightError === null) height.removeAttribute('aria-invalid');
    else height.setAttribute('aria-invalid', 'true');
    // The driving notice is for a driver: shown while the vehicle is the way of travelling, on a
    // map that has roads, and not to a shopper on foot (plan 14.8, decision 7).
    safety.hidden = state.site?.drivable !== true || state.mode !== 'vehicle';
    updatePicker(startPicker, view, 'start');
    updatePicker(destinationPicker, view, 'to');
    renderTrip(view);
    renderSheet(view);
    renderLevel(view);
    renderSteps(view);
    // The map is drawn again only when something it shows has changed, not on every tick.
    const stale = view.marker?.stale ?? null;
    if (mapView !== null && (drawnState !== state || drawnStale !== stale)) {
      if (
        drawnState?.shownLevel !== view.shownLevelRef &&
        levelPicker.classList.contains('is-grouped')
      ) {
        const button = levelButtonByRef.get(view.shownLevelRef ?? '');
        if (button) revealLevel(levelPicker, button);
      }
      mapView.show(view);
      drawnState = state;
      drawnStale = stale;
      // Fit the route once for each new route (a start, a destination, a way of travelling).
      if (state.routeKey !== null && state.routeKey !== fittedFor) mapView.recentre(view);
      fittedFor = state.routeKey ?? fittedFor;
    }
  };

  /**
   * Draws a change that comes by itself: a fix, or a closure's end. When it hides what has the
   * focus, the focus goes to what comes next on the page, and never to the page's body.
   */
  const keepingFocus = (draw: () => void) => {
    const held = document.activeElement;
    draw();
    const now = document.activeElement;
    if (held === document.body || (now !== document.body && !now?.closest('[hidden]'))) return;
    [nextStop, stops.querySelector('button'), addStop, destinationField]
      .find((button) => button?.hidden === false)
      ?.focus();
  };

  const reader = createReader(deps.speech, (label, note) => {
    const draw = () => setLine(readAloud, label);
    if (document.activeElement === readAloud) keepingFocus(draw);
    else draw();
    setLine(readNote, note);
  });
  readAloud.addEventListener('click', () => reader.press(state.selectedStep));
  window.addEventListener('pagehide', () => reader.stop());

  const watchPosition = () => {
    stopWatch?.();
    dispatch({ type: 'tracking_requested' });
    stopWatch = deps.positionWatch.start(
      (fix) => keepingFocus(() => dispatch({ type: 'fix_received', fix })),
      (reason) => keepingFocus(() => dispatch({ type: 'position_failed', reason })),
    );
    deps.wakeLock.request((wake) => dispatch({ type: 'wake_lock_changed', state: wake }));
  };

  // Called straight from the tap: Safari asks for location permission only in a user gesture.
  locate.addEventListener('click', watchPosition);
  recentre.addEventListener('click', () => mapView?.recentre(viewSession(state, deps.clock())));

  share.addEventListener('click', () => {
    const address = routeToShare(linkAddress, state);
    // A browser refuses a second share while its sheet is open, which would be taken for no sheet.
    if (address === null || sharing) return;
    sharing = true;
    // The sentence goes first, so that the same one is announced again.
    shared = null;
    render();
    const sharedRoute = state;
    void deps.share(address).then((result) => {
      sharing = false;
      shared = { address, note: shareNote(sharedRoute, result) };
      render();
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      reader.stop();
      return;
    }
    if (state.tracking !== 'on') return;
    // The browser drops the wake lock, and may pause the watch, while the page is hidden.
    watchPosition();
  });

  mode.addEventListener('change', () => {
    const chosen = mode.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value;
    const next = MODES.find((candidate) => candidate === chosen);
    if (next === undefined) return;
    dispatch({ type: 'mode_chosen', mode: next, at: deps.clock() });
    // The field comes back with what was typed in it, and with what is wrong with that.
    if (next === 'vehicle' && height.value.trim() !== '') leaveHeight();
  });
  // The height is asked once and kept for the visit; it is read from the field as it is typed.
  height.addEventListener('input', () => {
    dispatch({ type: 'height_set', heightM: parseHeightText(height.value), at: deps.clock() });
  });
  // What is wrong with it is said once the field is left, and once no finger or mouse is down: the
  // words move what is under them, which would lose the press that left the field.
  let [heightLeft, pressed] = [false, false];
  const sayHeight = () =>
    setTimeout(() => {
      if (!heightLeft || pressed) return;
      heightLeft = false;
      // Another tab or app takes the focus for a while, and gives it back.
      if (document.activeElement === height || state.mode !== 'vehicle') return;
      dispatch({ type: 'height_left', fault: heightFault(height.value) });
    });
  const leaveHeight = () => {
    heightLeft = true;
    sayHeight();
  };
  height.addEventListener('blur', leaveHeight);
  height.addEventListener('keydown', ({ key }) => {
    if (key === 'Enter') dispatch({ type: 'height_left', fault: heightFault(height.value) });
  });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(
      type,
      () => {
        pressed = type === 'pointerdown';
        if (!pressed) sayHeight();
      },
      true,
    );
  }

  /**
   * Each second: a closure whose end has come is opened again here, on the phone, without
   * asking the server (the route is worked out again); else the page is drawn as it was.
   */
  const tick = () => {
    const now = closureNow();
    if (state.closures.some((closure) => closure.endsAtMs <= now)) {
      keepingFocus(() => dispatch({ type: 'closures_checked', now, at: deps.clock() }));
    } else {
      render();
    }
  };
  window.setInterval(tick, TICK_MS);

  const showProblems = (intro: string, lines: readonly string[]) => {
    dispatch({ type: 'map_failed' });
    problemIntro.textContent = intro;
    // The public build has no list at all (src/developer-text.ts).
    problemList.replaceChildren(
      ...(!DEVELOPER_TEXT || lines.length === 0 ? [] : [findingList(lines)]),
    );
    problems.hidden = false;
    // The heading takes focus, so a screen reader reads it and the sentence under it (the one
    // live region of the page is in the status panel, which a message hides).
    const heading = requireElement('problems-heading', HTMLHeadingElement);
    heading.tabIndex = -1;
    heading.focus();
    trip.hidden = true;
    choosePanel.hidden = true;
    mapPanel.hidden = true;
    stepsPanel.hidden = true;
    locate.disabled = true;
    recentre.disabled = true;
  };

  /**
   * No map to show, and a fixed sentence for the visitor (page-messages.ts). In the development
   * server (`vite dev`) the detail (the checker's faults, why an open failed) is listed under it.
   */
  const showMessage = (key: PageMessageKey, detail: readonly string[]) => {
    const message = PAGE_MESSAGES[key];
    requireElement('problems-heading', HTMLHeadingElement).textContent = message.heading;
    showProblems(message.body, deps.development ? detail : []);
    // Only where trying again may get another answer: the page is loaded again, which opens
    // the same link once more.
    const tryAgain = requireElement('try-again', HTMLButtonElement);
    tryAgain.hidden = key !== 'try_again';
    tryAgain.addEventListener('click', deps.restart);
    // The sentence is the whole page: no status line that points at a list, and no position buttons.
    statusPanel.hidden = true;
    requireElement('actions', HTMLElement).hidden = true;
  };

  const showWarnings = (lines: readonly string[]) => {
    if (!DEVELOPER_TEXT || lines.length === 0) return;
    warningSummary.textContent = `${lines.length} warning${lines.length === 1 ? '' : 's'} about the map`;
    warningList.replaceChildren(findingList(lines));
    warnings.hidden = false;
  };

  /**
   * After the stop's picker: the focus on `field`, or on "Where are you?" when that is open again,
   * with what was said and the map above it in sight. Its heading opens no keyboard.
   */
  const focusAfterStop = (field: HTMLButtonElement) => {
    if (opened !== 'start') {
      field.focus();
      return;
    }
    const heading = requireElement('start-heading', HTMLHeadingElement);
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    // The page on a phone, the sheet beside the map on a wide screen; the heading at the least.
    statusPanel.scrollIntoView({ block: 'start' });
    mapPanel.scrollIntoView({ block: 'start' });
    heading.scrollIntoView({ block: 'nearest' });
  };

  /** Opens a picker (or closes it, when it is the one open) and moves the focus into it. */
  const openPicker = (which: Picking) => {
    const shown = pickerShown(opened, state);
    const closing = shown === which && opened === which;
    opened = !closing ? which : which === 'stop' ? stillAsked() : null;
    if (opened === 'stop') dispatch({ type: 'stop_picker_opened' });
    else render();
    const picker =
      which === 'start' ? startPicker : which === 'stop' ? stopPicker : destinationPicker;
    if (pickerShown(opened, state) === which) picker?.focus(which === 'stop');
    else if (which === 'stop') focusAfterStop(addStop);
  };

  /**
   * After a choice: the next picker that is needed, else the route, with the focus on the card's
   * field just chosen and the card in view. A jump, not a smooth scroll: nothing moves for a
   * reader who asked for reduced motion.
   */
  const afterChoice = (field: HTMLButtonElement) => {
    opened = stillAsked();
    render();
    if (opened === 'start') {
      startPicker?.focus();
      return;
    }
    field.focus();
    trip.scrollIntoView({ block: 'start' });
  };

  const closePicker = (field: HTMLButtonElement) => {
    opened = null;
    render();
    field.focus();
  };

  const closeStopPicker = (field: HTMLButtonElement) => {
    opened = stillAsked();
    render();
    focusAfterStop(field);
  };

  /**
   * A place tapped on the map: the start or a later stop while its picker is open, else the destination.
   * A tap the session refuses (a kiosk as a destination) changes nothing.
   */
  const choosePlace = (ref: string) => {
    const before = state;
    const picking = pickerShown(opened, state);
    if (picking === 'start') {
      dispatch({ type: 'start_chosen', start: { kind: 'place', ref } });
      if (state !== before) afterChoice(startField);
    } else if (picking === 'stop') {
      dispatch({ type: 'stop_added', ref });
      if (state === before) return;
      if (state.stopEdit === null) afterChoice(destinationField);
      else {
        const field = afterEditButton();
        closeStopPicker(field);
        // Keep the other stops and Next stop in sight above the last Remove button.
        if (field !== addStop && opened === null) field.scrollIntoView({ block: 'end' });
      }
    } else {
      dispatch({ type: 'destination_chosen', ref });
      if (state !== before) afterChoice(destinationField);
    }
  };

  interface Tap {
    readonly event: MouseEvent;
    readonly onStops: boolean;
  }
  let click: Tap | null = null;
  /** The last click that did something: the first tap of a double tap, if one follows. */
  let tapped: Tap | null = null;
  /** A click on the map does something when it chooses a place. */
  const chooseOnMap = (ref: string) => {
    const before = state;
    choosePlace(ref);
    if (state !== before) tapped = click;
  };

  startField.addEventListener('click', () => openPicker('start'));
  destinationField.addEventListener('click', () => openPicker('destination'));
  addStop.addEventListener('click', () => openPicker('stop'));
  // A press on Next stop or Remove moves other buttons under the finger and the focus, and one
  // elsewhere can bring these two there, so what is left of a double tap or of a held key would
  // press again. An iPhone counts each tap as a first one: the time and the place tell. A click
  // that a key or a script made has no place.
  document.addEventListener(
    'click',
    (event) => {
      if (event.detail === 0) return;
      const control =
        event.target instanceof Element
          ? event.target.closest('button, a, summary, label, input')
          : null;
      // Read now: the press takes a Remove button off the page.
      const onStops = control?.matches('#next-stop, #stops button') ?? false;
      if (
        tapped !== null &&
        (tapped.onStops || onStops) &&
        event.timeStamp - tapped.event.timeStamp < DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - tapped.event.clientX, event.clientY - tapped.event.clientY) <
          DOUBLE_TAP_PX
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      click = { event, onStops };
      if (control !== null) tapped = click;
    },
    true,
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.repeat && event.target instanceof HTMLButtonElement)
      event.preventDefault();
  });
  nextStop.addEventListener('click', () => {
    dispatch({ type: 'next_stop', at: deps.clock() });
    afterChoice(destinationField);
  });
  swapIcon.replaceChildren(icon('swap'));
  swap.addEventListener('click', () => dispatch({ type: 'swap_requested' }));

  const showChoices = () => {
    const site = state.site;
    if (site === null) return;
    trip.hidden = false;
    // Only the ways of travelling the map has: no vehicle on a campus of footpaths, and no
    // walking on a map of roads alone.
    for (const chip of mode.querySelectorAll<HTMLElement>('.chip')) {
      const wanted = chip.dataset['mode'];
      chip.hidden = wanted === 'vehicle' ? !site.drivable : !site.walkable;
    }
    startPicker = placePicker({
      id: 'start',
      heading: 'Where are you?',
      places: site.places,
      onChoose: (ref) => {
        dispatch({ type: 'start_chosen', start: { kind: 'place', ref } });
        afterChoice(startField);
      },
      onClose: () => closePicker(startField),
      ...(site.levels.some((level) => level.outdoor)
        ? {
            extra: {
              label: 'Use my position (GPS)',
              note: 'GPS works outdoors only. Your position stays on this phone.',
              // From the tap, as "Show my position" is: Safari asks only in a user gesture.
              onChoose: () => {
                dispatch({ type: 'start_chosen', start: { kind: 'gps' }, at: deps.clock() });
                watchPosition();
                afterChoice(startField);
              },
            },
          }
        : {}),
    });
    const onNearest = (kind: WayfindingNearestKind) => {
      dispatch({ type: 'nearest_chosen', kind, at: deps.clock() });
      afterChoice(destinationField);
    };
    destinationPicker = placePicker({
      id: 'destination',
      heading: 'Where are you going?',
      places: site.destinations,
      onChoose: (ref) => {
        dispatch({ type: 'destination_chosen', ref });
        afterChoice(destinationField);
      },
      onNearest,
      onClose: () => closePicker(destinationField),
    });
    startHost.replaceChildren(startPicker.element);
    destinationHost.replaceChildren(destinationPicker.element);
    stopPicker = placePicker({
      id: 'stop',
      heading: 'Add a stop',
      places: site.destinations,
      listed: site.stopChoices,
      onChoose: choosePlace,
      onNearest,
      onClose: () => closeStopPicker(addStop),
    });
    stopPicker.setClosable(true);
    stopHost.replaceChildren(stopPicker.element);
    // With at most one building the buttons stay directly in the Level group.
    const groups = pickerGroups(site.levels);
    const grouped = groups.length > 1;
    levelPicker.classList.toggle('is-grouped', grouped);
    levelButtonByRef.clear();
    levelButtons.replaceChildren(
      ...groups.flatMap(({ name, levels }, index): HTMLElement[] => {
        const buttons = levels.map((level) => {
          const shared =
            grouped &&
            levels.some(
              (other) => other !== level && other.name.toLowerCase() === level.name.toLowerCase(),
            );
          const wide = grouped && !shared ? level.name : level.label;
          const button = el('button', { className: 'level' }, [
            el('span', { className: 'level-name', text: wide }),
            el('span', { className: 'level-hint', text: level.shortName }),
          ]);
          button.type = 'button';
          if (wide !== level.label)
            button.setAttribute('aria-label', `${level.label}, ${level.shortName}`);
          button.setAttribute('aria-pressed', 'false');
          button.addEventListener('click', () => dispatch({ type: 'level_shown', ref: level.ref }));
          levelButtonByRef.set(level.ref, button);
          return button;
        });
        if (!grouped) return buttons;
        const group = el('div', { className: 'level-group' });
        group.setAttribute('role', 'group');
        if (name === null) group.setAttribute('aria-label', 'Other levels');
        else {
          const heading = el('h4', { text: name });
          heading.id = `level-building-${index}`;
          group.setAttribute('aria-labelledby', heading.id);
          group.append(heading);
        }
        group.append(el('div', { className: 'level-buttons' }, buttons));
        return [group];
      }),
    );
    levelPicker.hidden = site.levels.length < 2;
  };

  /** The checked map is on screen: the choices, the map and, for a link, what it asked for. */
  const showMap = (checked: CheckedWayfindingMap, link: LinkLoad | null) => {
    dispatch({ type: 'map_loaded', checked });
    showChoices();
    if (link !== null) {
      clockOffsetMs = link.clockOffsetMs;
      dispatch({
        type: 'closures_set',
        closures: link.closures,
        now: closureNow(),
        at: deps.clock(),
      });
      // The link's own starting place, then the fragment's values over it (deep-link.ts).
      if (state.site !== null) {
        for (const event of deepLinkEvents(state.site, deps.link, link.startRef)) dispatch(event);
      }
      // A destination from the link and no start: ask where the visitor is, as afterChoice does.
      if (state.destinationRef !== null && state.start === null) opened = 'start';
      masthead.classList.add('has-title');
      pageTitle.className = 'page-title';
      pageTitle.textContent = link.publicTitle;
      document.title = link.publicTitle;
      setLine(pageHost, deps.host);
      about.hidden = false;
    }
    // The page works without a map: where the browser cannot make one (no WebGL), where making
    // it fails, and where the map's own file does not arrive after the page's (a poor signal).
    const withoutMap = () => {
      mapView = null;
      // With the levels, which have nothing to show.
      mapPanel.hidden = true;
      setLine(
        mapMessage,
        'The map cannot be drawn. Choosing places, the steps and your position still work.',
      );
      recentre.disabled = true;
    };
    try {
      mapView = deps.createMapView(mapContainer, checked, chooseOnMap, {
        logos: link === null,
        onFailed: withoutMap,
      });
    } catch (error) {
      console.warn('The map could not be made', error);
      mapView = null;
    }
    if (mapView === null) withoutMap();
    tellChoosable();
    render();
  };

  const onLoaded = (load: PageLoad) => {
    if (load.kind === 'message') {
      showMessage(load.message, load.message === 'no_link' ? [] : load.detail);
      return;
    }
    if (load.kind === 'link') {
      if (deps.development) showWarnings(load.warnings);
      showMap(load.checked, load);
      return;
    }
    // The files mode, which the public build does not have (page-source.ts never gives it there).
    if (!DEVELOPER_TEXT) {
      showMessage('cannot_show', []);
      return;
    }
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
    showMap(checked.checked, null);
  };

  render();
  deps.loadPage().then(onLoaded, (error: unknown) => {
    console.warn('The map could not be loaded', error);
    showMessage('cannot_show', [error instanceof Error ? error.message : 'Unknown error']);
  });
}

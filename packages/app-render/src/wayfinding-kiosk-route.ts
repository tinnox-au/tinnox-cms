import {
  WAYFINDING_EMERGENCY_CALL,
  WAYFINDING_NEAREST_KINDS,
  WAYFINDING_NEAREST_WORDS,
  wayfindingEmergencyLabel,
  type WayfindingKioskPart,
  type WayfindingKioskRouteView,
  type WayfindingPathsNotice,
  type WayfindingScreenRoute,
} from '@tinnox/contracts';
import { div, px, setStyles, type Styles } from './dom.ts';
import {
  mapText,
  NBSP,
  ONE_LINE,
  span,
  TWO_LINES,
  type KioskControls,
} from './wayfinding-kiosk-controls.ts';
import { KIOSK, KIOSK_LINE, stepPages, type KioskLayout } from './wayfinding-kiosk-layout.ts';
import { emergencyPlace, NAME_MAX, PATHS_KNOWN, PATHS_LINE } from './wayfinding-look.ts';

// The controls of Route (CMS-118; docs/wayfinding-kiosk-design.md section 5): where the visitor
// goes, how far it is, the levels, and the steps in pages.

/** The most of a destination's name: about two lines. */
const TITLE_MAX = 80;

const minutes = (n: number): string => `${String(n)}${NBSP}min`;
const distance = (metres: number): string =>
  metres >= 1000 ? `${(metres / 1000).toFixed(1)}${NBSP}km` : `${String(metres)}${NBSP}m`;

type Found = NonNullable<WayfindingKioskRouteView['route']>;
type Notice = WayfindingPathsNotice | null;
type Sentence = readonly WayfindingKioskPart[];

/** A sentence in parts: our words as they are, a name of the map in bold and in its own direction. */
function sentence(parts: Sentence, styles: Styles): HTMLElement {
  const el = div(styles);
  el.append(
    ...parts.map((part) =>
      'own' in part
        ? document.createTextNode(part.own)
        : mapText(part, NAME_MAX, { 'font-weight': '700' }),
    ),
  );
  return el;
}

const ASK_STAFF = 'Ask staff for help.';
const own = (...sentences: string[]): Sentence => [{ own: sentences.join(' ') }];

/** The words for the nearest of a kind, on a route to one. */
function nearestWords({ map, nearest, to }: WayfindingKioskRouteView) {
  const kind = nearest?.kind ?? emergencyPlace(map, to.ref)?.kind;
  const known = WAYFINDING_NEAREST_KINDS.find((each) => each === kind);
  return known === undefined ? null : WAYFINDING_NEAREST_WORDS[known];
}

/**
 * What a visitor must know beside the way's time: that there is none, or of the other way there.
 * `first`: of the way that shows, and so to be read before its steps; else of what "Avoid steps"
 * would do.
 */
function besideOf(
  route: WayfindingKioskRouteView,
  notice: Notice,
): { readonly words: Sentence; readonly first: boolean } | null {
  const now = (...sentences: string[]) => ({ words: own(...sentences), first: true });
  const other = (words: string) => ({ words: own(words), first: false });
  const { avoidSteps, nearest } = route;
  const words = nearestWords(route);
  const noStepFree =
    avoidSteps?.unsure === true && words !== null
      ? words.unsureStepFree
      : 'No step-free route to this place from here.';
  if (route.route === null) {
    const known = notice === null ? [] : [PATHS_KNOWN[notice]];
    const help = notice === null ? [] : [ASK_STAFF];
    if (nearest !== undefined && words !== null) {
      return now(nearest.unsure === true ? words.unsure : words.none, ...known);
    }
    const none = 'There is no route to this place from here.';
    return now(avoidSteps?.on === true ? noStepFree : none, ...known, ...help);
  }
  if (avoidSteps === null) return null;
  if (avoidSteps.other === true && words !== null) {
    if (!avoidSteps.on) return other(words.another);
    // `closedOf` says it otherwise.
    return nearest?.closed === undefined ? now(words.isAnother) : null;
  }
  if (avoidSteps.action === null) return now(noStepFree);
  if (avoidSteps.times === null) return null;
  const { walkMinutes, stepFreeMinutes } = avoidSteps.times;
  return other(`${minutes(walkMinutes)}, or ${minutes(stepFreeMinutes)} avoiding steps`);
}

/** What closed paths have changed of the way: said in front of its steps. */
function closedOf(route: WayfindingKioskRouteView): Sentence[] {
  const words = nearestWords(route);
  const closed = route.nearest?.closed;
  return [
    ...(route.changed === true ? [own('This route has changed. A path on it was closed.')] : []),
    ...(closed === undefined || words === null
      ? []
      : [
          [
            { own: `${closed.stepFree ? words.closedStepFree : words.closed} ` },
            closed.name,
            { own: ' · ' },
            closed.level,
            { own: '. This route leads to another one.' },
          ],
        ]),
  ];
}

/** The destination's name and "Done". */
function topRow(ui: KioskControls, route: WayfindingKioskRouteView, height: number): HTMLElement {
  const { mm } = ui;
  const top = div({
    display: 'flex',
    flex: 'none',
    gap: mm(KIOSK.gap),
    'align-items': 'flex-start',
    'justify-content': 'space-between',
    'min-height': mm(height),
  });
  const name = mapText(route.to.name, TITLE_MAX, {
    ...TWO_LINES,
    'font-weight': '800',
    flex: '1',
    // One line stands level with "Done".
    'margin-top': 'auto',
    'margin-bottom': 'auto',
  });
  name.dataset['kiosk'] = 'to';
  top.append(ui.fitted(name), ui.done(route.done, height));
  return top;
}

/** What the place is and how far, then what a visitor must know of the way, a line each. */
function aboutLines(
  ui: KioskControls,
  route: WayfindingKioskRouteView,
  notice: Notice,
): HTMLElement[] {
  // The level, then the time and the distance: only the level's name gives way.
  const about = div({ display: 'flex', flex: 'none', 'white-space': 'pre' });
  about.dataset['kiosk'] = 'about';
  const sign = emergencyPlace(route.map, route.to.ref);
  const { avoidSteps, route: found } = route;
  const beside = besideOf(route, notice);
  // Not where the sentence about another one says it: a low panel has no line for both.
  const what =
    sign === undefined || (avoidSteps?.other === true && beside !== null)
      ? null
      : wayfindingEmergencyLabel(sign);
  if (what !== null) about.append(span(`${what} · `, { flex: 'none' }));
  about.append(ui.fitted(mapText(route.to.level, NAME_MAX, ONE_LINE)));
  const lines: HTMLElement[] = [about];
  if (found !== null) {
    const way = `About ${minutes(found.minutes)} · ${distance(found.metres)}`;
    // On a line of its own under what an emergency place is, which leaves it no room.
    if (what === null) about.append(span(` · ${way}`, { flex: 'none' }));
    else {
      const el = div({ flex: 'none' }, way);
      // It can go up to the level again (`giving`).
      if (route.nearest?.closed !== undefined) el.dataset['kiosk'] = 'way';
      lines.push(el);
    }
  }
  for (const parts of [
    ...(sign === undefined ? [] : [own(WAYFINDING_EMERGENCY_CALL)]),
    ...(beside === null ? [] : [beside.words]),
  ]) {
    const el = sentence(parts, { flex: 'none' });
    el.dataset['kiosk'] = 'says';
    lines.push(el);
  }
  return lines;
}

/** "Avoid steps" and "Back". */
function waysRow(
  { mm, control }: KioskControls,
  { avoidSteps, back }: WayfindingKioskRouteView,
  height: number,
): HTMLElement {
  const ways = div({
    display: 'flex',
    flex: 'none',
    height: mm(height),
    gap: mm(KIOSK.gap),
    'justify-content': 'space-between',
  });
  if (avoidSteps !== null) {
    const avoid = control(
      'avoid-steps',
      avoidSteps.action,
      { flex: 'none' },
      [`Avoid steps: ${avoidSteps.on ? 'on' : 'off'}`],
      avoidSteps.on ? 'showing' : 'plain',
    );
    avoid.setAttribute('aria-pressed', String(avoidSteps.on));
    ways.append(avoid);
  }
  ways.append(control('back', back, { flex: 'none', 'margin-left': 'auto' }, ['Back']));
  return ways;
}

const CLEARS = 'Done clears this route from the screen.';

/** The controls of Route. `fitRoute` fills the levels and the steps once they are on the page. */
export function routeControls(
  ui: KioskControls,
  route: WayfindingKioskRouteView,
  { sizes }: KioskLayout,
  notice: Notice,
): HTMLElement[] {
  const lines = [
    topRow(ui, route, sizes.control),
    ...aboutLines(ui, route, notice),
    waysRow(ui, route, sizes.control),
  ];
  if (route.route === null) return lines;
  const levels = div({
    display: 'flex',
    flex: 'none',
    'flex-wrap': 'wrap',
    gap: ui.mm(KIOSK.gap),
  });
  levels.dataset['kiosk'] = 'levels';
  const steps = div({ flex: '1', 'min-height': '0', overflow: 'hidden' });
  steps.dataset['kiosk'] = 'steps';
  // Under the steps, whose room it takes: it moves no control when it comes or goes.
  const { avoidSteps } = route;
  const isLost = avoidSteps !== null && avoidSteps.action === null && avoidSteps.other !== true;
  const words = notice === null ? [] : [PATHS_LINE[notice], ...(isLost ? [ASK_STAFF] : [])];
  const paths = notice === null ? [] : [div({ flex: 'none' }, words.join(' '))];
  for (const el of paths) el.dataset['kiosk'] = 'paths';
  const clears = div({ flex: 'none' }, CLEARS);
  return [...lines, levels, steps, ...paths, clears];
}

/** The most the first row takes, on Route with a name of two lines: the warning starts under it. */
export const titleHeight = ({ sizes }: KioskLayout): number =>
  Math.max(sizes.control, 2 * sizes.font * KIOSK_LINE);

/** The level buttons, by name where the names fit in one row. */
function fitLevels(ui: KioskControls, levels: HTMLElement, found: Found, tall: number): void {
  const { mm, control, fitted } = ui;
  const showing = Math.max(
    0,
    found.levels.findIndex((level) => level.showing),
  );
  const buttons = (short: boolean, from: number, to: number): void => {
    for (const el of levels.children) ui.forget(el);
    levels.replaceChildren(
      ...found.levels.slice(from, to).map((level, n) => {
        const name = mapText(short ? level.shortName : level.name);
        const el = control(
          `level-${String(from + n)}`,
          level.action,
          {
            flex: 'none',
            'min-width': mm(tall),
            'max-width': '100%',
            height: mm(tall),
            ...ONE_LINE,
          },
          [name],
          level.showing ? 'showing' : 'plain',
        );
        if (level.showing) el.append(' showing');
        fitted(name, el);
        el.setAttribute('aria-pressed', String(level.showing));
        return el;
      }),
    );
  };
  const rows = (): number =>
    Math.round((levels.offsetHeight / ui.pxPerMm + KIOSK.gap) / (tall + KIOSK.gap));
  buttons(false, 0, found.levels.length);
  if (rows() > 1) buttons(true, 0, found.levels.length);
  // More than two rows of short names: the ones about the level that is showing. Never that
  // level alone: only a level's button changes the level, so the levels beside it must stay.
  for (let about = found.levels.length - 1; rows() > 2 && about > 0; about -= 1) {
    buttons(true, Math.max(0, showing - about), showing + about + 1);
  }
}

/** A part of one thing on a page: its key, its first line shown and how many. */
interface PagePart {
  readonly key: string;
  readonly from: number;
  readonly lines: number;
}
/**
 * How a route's steps were last cut into pages: the pages, whether the screen has said something
 * of closed paths on that route, how much gave way for it, and how many pages that were read are
 * gone since. Held by the route's line, and so for as long as that route is shown.
 */
export type StepsCuts = WeakMap<
  WayfindingScreenRoute,
  {
    readonly pages: readonly (readonly PagePart[])[];
    readonly told: boolean;
    readonly given: number;
    readonly gone: number;
  }
>;

/** The fewest lines of steps on a page. */
const LEAST_LINES = 2;

/**
 * What closed paths have changed of the way and then the steps, cut into pages of the room they
 * have: the page that is showing, and its paging.
 */
function fitSteps(
  ui: KioskControls,
  controls: HTMLElement,
  steps: HTMLElement,
  route: WayfindingKioskRouteView,
  found: Found,
  sizes: KioskLayout['sizes'],
  notice: Notice,
  cuts: StepsCuts,
): void {
  const { mm, control } = ui;
  const line = sizes.font * KIOSK_LINE * ui.pxPerMm;
  // Each page goes on where the one before it ended, though a sentence or the line under the steps
  // has come or gone since: so no step is passed over, and what is new is said on the page that
  // shows. Where nothing was said of closed paths, each page is cut for itself.
  const known = cuts.get(found.line);
  const told = notice !== null || known?.told === true;
  const asked = Math.max(0, found.stepsPage.page - (known?.gone ?? 0));
  let before: readonly (readonly PagePart[])[] = [];
  let at = asked;

  /** What is said in front of the first step and behind the last. */
  let front = closedOf(route);
  let behind: Sentence[] = [];
  const items = new Map<string, HTMLElement>();
  let left: PagePart[] = [];
  const paging = ui.pagingRow(null, '', null, sizes.control);
  const cutUp = (): (readonly PagePart[])[] => {
    const size = { room: steps.clientHeight + 0.5, line, gap: KIOSK.gap * ui.pxPerMm };
    const rest = stepPages(
      left.map(({ lines }) => lines),
      size,
    );
    return [
      ...before,
      ...rest.map((page) =>
        page.flatMap(({ step, from, lines }) => {
          const part = left[step];
          return part === undefined ? [] : [{ key: part.key, from: part.from + from, lines }];
        }),
      ),
    ].filter((page) => page.length > 0);
  };
  const cut = (): (readonly PagePart[])[] => {
    items.clear();
    const add = (key: string, parts: Sentence, styles: Styles = {}): void => {
      items.set(key, sentence(parts, { 'overflow-wrap': 'anywhere', ...styles }));
    };
    for (const parts of front) add(JSON.stringify(parts), parts, { 'font-weight': '700' });
    found.steps.forEach((parts, n) => {
      add(String(n), parts);
    });
    for (const parts of behind) add(JSON.stringify(parts), parts);
    steps.replaceChildren(...items.values());
    // A page whose sentences have all gone counts no more. With all of it read, the last page that
    // still says something is cut again for the room there is now: what it was cut for may have
    // gone, and the room it had.
    const read = told ? (known?.pages.slice(0, asked) ?? []) : [];
    before = read.filter((page) => page.some(({ key }) => items.has(key)));
    at = asked - (read.length - before.length);
    // The first page says all in its order. After pages that were read what is new comes first, and
    // the rest keeps the order it had. So a sentence that came on a later page is said there and on
    // the first page, hides no page between them, and a page drawn again is the same.
    const last = behind.map((parts) => JSON.stringify(parts));
    const cutBefore = before.length > 0 ? (known?.pages ?? []) : [];
    const keysOf = (some: typeof cutBefore) => some.flatMap((page) => page.map(({ key }) => key));
    const old = keysOf(cutBefore);
    const order = [
      ...front.map((parts) => JSON.stringify(parts)).filter((key) => !old.includes(key)),
      ...keysOf(cutBefore.slice(asked)),
      ...items.keys(),
    ];
    const inOrder = new Set([...order.filter((key) => !last.includes(key)), ...last]);
    for (;;) {
      const done = new Map(before.flat().map(({ key, from, lines }) => [key, from + lines]));
      left = [...inOrder].flatMap((key) => {
        const el = items.get(key);
        if (el === undefined) return [];
        const from = done.get(key) ?? 0;
        const lines = Math.max(1, Math.round(el.offsetHeight / line)) - from;
        return lines > 0 ? [{ key, from, lines }] : [];
      });
      if (left.length > 0 || before.length === 0) break;
      before = before.slice(0, -1);
    }
    paging.remove();
    if (cutUp().length > 1) steps.before(paging);
    return cutUp();
  };

  let pages = cut();
  const isStep = ({ key }: PagePart): boolean => !Number.isNaN(Number(key));
  /**
   * The page that shows has few lines of steps; or, on a way to an emergency place, not all that
   * is new and the step after it, or, as the first page, not the whole first step.
   */
  const isShort = (): boolean => {
    // A page has a line at least, also where there is no room for one.
    if (steps.clientHeight < (pages.length < 2 ? 1 : LEAST_LINES) * line) return true;
    if (emergencyPlace(route.map, route.to.ref) === undefined) return false;
    const next = left.findIndex(isStep);
    const step = left[next];
    if (step === undefined || (next === 0 && at > 0)) return false;
    return !pages[Math.min(at, pages.length - 1)]?.some(
      ({ key, from, lines }) => key === step.key && from + lines === step.from + step.lines,
    );
  };
  const beside = besideOf(route, notice);
  const says = [...controls.querySelectorAll('[data-kiosk="says"]')].findLast(
    (el) => !steps.contains(el),
  );
  // On a low panel, what says least gives way for that, one after the other, and stays away on
  // the other pages of the route.
  const giving = [
    // The button of the only level: the line with the time names it, and it switches nothing.
    () => {
      const levels = controls.querySelector('[data-kiosk="levels"]');
      if (found.levels.length > 1 || levels === null) return;
      levels.remove();
    },
    // What "Avoid steps" would do: behind the last step, and said of the button itself.
    () => {
      if (beside === null || beside.first) return;
      says?.remove();
      behind = [beside.words];
      controls
        .querySelector('[data-kiosk="avoid-steps"]')
        ?.setAttribute('aria-description', says?.textContent ?? '');
    },
    () => {
      controls.lastElementChild?.remove();
      behind = [...behind, own(CLEARS)];
    },
    // What the place is, which the sentence about the nearest says: the time goes up beside the
    // level.
    () => {
      const [about, way] = ['about', 'way'].map((id) =>
        controls.querySelector(`[data-kiosk="${id}"]`),
      );
      if (!about || !way) return;
      way.prepend(' · ');
      about.replaceChildren(ui.fitted(mapText(route.to.level, NAME_MAX, ONE_LINE)), way);
    },
    () => {
      if (beside === null || !beside.first) return;
      says?.remove();
      front = [...front, beside.words];
    },
  ];
  let given = 0;
  for (const give of giving) {
    if (notice === null || (given >= (known?.given ?? 0) && !isShort())) break;
    give();
    given += 1;
    pages = cut();
  }

  const page = Math.min(at, pages.length - 1);
  if (pages.length > 1) {
    const { previous, next } = found.stepsPage;
    const more =
      next === null || page === pages.length - 1
        ? null
        : control('steps-next', next, { flex: 'none' }, ['More steps']);
    const row = ui.pagingRow(
      previous === null || page === 0
        ? null
        : control('steps-previous', previous, { flex: 'none' }, ['Previous steps']),
      '',
      more,
      sizes.control,
    );
    // Only sentences so far, which could be read as all there is. Beside "Previous steps" there
    // may be no room for the longer words.
    if (more !== null && !pages.slice(0, page + 1).some((each) => each.some(isStep))) {
      more.textContent = 'Show the way';
      ui.fitted(more, row, 'More steps');
    }
    paging.replaceWith(row);
  }
  cuts.set(found.line, { pages, told, given, gone: told ? found.stepsPage.page - page : 0 });
  steps.replaceChildren(
    ...(pages[page] ?? []).flatMap((part, n) => {
      const el = items.get(part.key);
      if (el === undefined) return [];
      const window = div({
        height: px(part.lines * line),
        overflow: 'hidden',
        'margin-top': n === 0 ? '0' : mm(KIOSK.gap),
      });
      window.dataset['kiosk'] = isStep(part) ? 'step' : 'says';
      setStyles(el, { 'margin-top': px(-part.from * line) });
      window.append(el);
      return [window];
    }),
  );
}

/** The parts of Route that only measured text can settle, once its controls are on the page. */
export function fitRoute(
  ui: KioskControls,
  controls: HTMLElement,
  route: WayfindingKioskRouteView,
  { sizes }: KioskLayout,
  notice: Notice,
  cuts: StepsCuts,
): void {
  const { route: found } = route;
  const levels = controls.querySelector<HTMLElement>('[data-kiosk="levels"]');
  const steps = controls.querySelector<HTMLElement>('[data-kiosk="steps"]');
  if (levels === null || steps === null || found === null) return;
  fitLevels(ui, levels, found, sizes.control);
  fitSteps(ui, controls, steps, route, found, sizes, notice, cuts);
}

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

/** What a visitor must know beside the way's time: that there is none, or of the other way there. */
function besideOf(route: WayfindingKioskRouteView, notice: Notice): Sentence | null {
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
      return own(nearest.unsure === true ? words.unsure : words.none, ...known);
    }
    const none = 'There is no route to this place from here.';
    return own(avoidSteps?.on === true ? noStepFree : none, ...known, ...help);
  }
  if (avoidSteps === null) return null;
  if (avoidSteps.other === true && words !== null) {
    if (!avoidSteps.on) return own(words.another);
    // `closedOf` says it otherwise.
    return nearest?.closed === undefined ? own(words.isAnother) : null;
  }
  if (avoidSteps.action === null) return own(noStepFree);
  if (avoidSteps.times === null) return null;
  const { walkMinutes, stepFreeMinutes } = avoidSteps.times;
  return own(`${minutes(walkMinutes)}, or ${minutes(stepFreeMinutes)} avoiding steps`);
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
  // Not where the sentence about another one says it: a low panel has no line for both.
  const what =
    sign === undefined || avoidSteps?.other === true ? null : wayfindingEmergencyLabel(sign);
  if (what !== null) about.append(span(`${what} · `, { flex: 'none' }));
  about.append(ui.fitted(mapText(route.to.level, NAME_MAX, ONE_LINE)));
  const lines: HTMLElement[] = [about];
  if (found !== null) {
    const way = `About ${minutes(found.minutes)} · ${distance(found.metres)}`;
    // On a line of its own under what an emergency place is, which leaves it no room.
    if (what === null) about.append(span(` · ${way}`, { flex: 'none' }));
    else lines.push(div({ flex: 'none' }, way));
  }
  const beside = besideOf(route, notice);
  for (const parts of [
    ...(sign === undefined ? [] : [own(WAYFINDING_EMERGENCY_CALL)]),
    ...(beside === null ? [] : [beside]),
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
 * The pages a route's steps were last cut into, and whether the screen has said something of
 * closed paths on that route. Held by the route's line, and so for as long as it is shown.
 */
export type StepsCuts = WeakMap<
  WayfindingScreenRoute,
  { readonly pages: readonly (readonly PagePart[])[]; readonly told: boolean }
>;

/** The fewest lines of steps on a page, whatever else is said. */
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
  const asked = found.stepsPage.page;
  const known = asked === 0 ? undefined : cuts.get(found.line);
  const told = notice !== null || known?.told === true;
  const before = told ? (known?.pages.slice(0, asked) ?? []) : [];
  const read = new Map(before.flat().map(({ key, from, lines }) => [key, from + lines]));
  const items = new Map<string, HTMLElement>();
  let left: PagePart[] = [];
  const put = (said: readonly Sentence[], last: readonly Sentence[]): void => {
    items.clear();
    const add = (key: string, parts: Sentence, styles: Styles): void => {
      items.set(key, sentence(parts, { 'overflow-wrap': 'anywhere', ...styles }));
    };
    for (const parts of said) add(JSON.stringify(parts), parts, { 'font-weight': '700' });
    found.steps.forEach((parts, n) => {
      add(String(n), parts, {});
    });
    for (const parts of last) add(JSON.stringify(parts), parts, {});
    steps.replaceChildren(...items.values());
    left = [...items].flatMap(([key, el]) => {
      const from = read.get(key) ?? 0;
      const lines = Math.max(1, Math.round(el.offsetHeight / line)) - from;
      return lines > 0 ? [{ key, from, lines }] : [];
    });
  };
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
  const closed = closedOf(route);
  put(closed, []);
  // The line about closed paths takes its room here, and no control moves for it. Where that
  // leaves too little, on a low panel, the sentence under it goes after the last step, and then
  // the one over the controls in front of the first.
  const least = LEAST_LINES * line + (sizes.control + KIOSK.gap) * ui.pxPerMm;
  const isShort = () => notice !== null && steps.clientHeight < least && cutUp().length > 1;
  if (isShort()) {
    controls.lastElementChild?.remove();
    put(closed, [own(CLEARS)]);
  }
  const beside = besideOf(route, notice);
  if (beside !== null && isShort()) {
    [...controls.querySelectorAll('[data-kiosk="says"]')]
      .findLast((el) => !steps.contains(el))
      ?.remove();
    put([...closed, beside], [own(CLEARS)]);
  }
  let pages = cutUp();
  let page = 0;
  if (pages.length > 1) {
    const paging = ui.pagingRow(null, '', null, sizes.control);
    steps.before(paging);
    pages = cutUp();
    page = Math.min(asked, pages.length - 1);
    const { previous, next } = found.stepsPage;
    paging.replaceWith(
      ui.pagingRow(
        previous === null || page === 0
          ? null
          : control('steps-previous', previous, { flex: 'none' }, ['Previous steps']),
        '',
        next === null || page === pages.length - 1
          ? null
          : control('steps-next', next, { flex: 'none' }, ['More steps']),
        sizes.control,
      ),
    );
  }
  cuts.set(found.line, { pages, told });
  steps.replaceChildren(
    ...(pages[page] ?? []).flatMap(({ key, from, lines }, n) => {
      const el = items.get(key);
      if (el === undefined) return [];
      const window = div({
        height: px(lines * line),
        overflow: 'hidden',
        'margin-top': n === 0 ? '0' : mm(KIOSK.gap),
      });
      window.dataset['kiosk'] = Number.isNaN(Number(key)) ? 'says' : 'step';
      setStyles(el, { 'margin-top': px(-from * line) });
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

import {
  WAYFINDING_EMERGENCY_CALL,
  WAYFINDING_NEAREST_KINDS,
  WAYFINDING_NEAREST_WORDS,
  wayfindingEmergencyLabel,
  type WayfindingKioskRouteView,
} from '@tinnox/contracts';
import { div, px, setStyles } from './dom.ts';
import {
  mapText,
  NBSP,
  ONE_LINE,
  span,
  TWO_LINES,
  type KioskControls,
} from './wayfinding-kiosk-controls.ts';
import { KIOSK, KIOSK_LINE, stepPages, type KioskLayout } from './wayfinding-kiosk-layout.ts';
import { emergencyPlace, NAME_MAX } from './wayfinding-look.ts';

// The controls of Route (CMS-118; docs/wayfinding-kiosk-design.md section 5): where the visitor
// goes, how far it is, the levels, and the steps in pages.

/** The most of a destination's name: about two lines. */
const TITLE_MAX = 80;

const minutes = (n: number): string => `${String(n)}${NBSP}min`;
const distance = (metres: number): string =>
  metres >= 1000 ? `${(metres / 1000).toFixed(1)}${NBSP}km` : `${String(metres)}${NBSP}m`;

type Found = NonNullable<WayfindingKioskRouteView['route']>;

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
function aboutLines(ui: KioskControls, route: WayfindingKioskRouteView): HTMLElement[] {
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
  const say = (words: string): void => {
    const el = div({ flex: 'none' }, words);
    el.dataset['kiosk'] = 'says';
    lines.push(el);
  };
  if (sign !== undefined) say(WAYFINDING_EMERGENCY_CALL);
  const nearestKind = WAYFINDING_NEAREST_KINDS.find((kind) => kind === sign?.kind);
  if (found === null) say('There is no route to this place from here.');
  else if (avoidSteps?.other === true && nearestKind !== undefined) {
    const { another, isAnother } = WAYFINDING_NEAREST_WORDS[nearestKind];
    say(avoidSteps.on ? isAnother : another);
  } else if (avoidSteps !== null && avoidSteps.action === null)
    say('No step-free route to this place from here.');
  else if (avoidSteps !== null && avoidSteps.times !== null) {
    const { walkMinutes, stepFreeMinutes } = avoidSteps.times;
    say(`${minutes(walkMinutes)}, or ${minutes(stepFreeMinutes)} avoiding steps`);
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

/** The controls of Route. `fitRoute` fills the levels and the steps once they are on the page. */
export function routeControls(
  ui: KioskControls,
  route: WayfindingKioskRouteView,
  { sizes }: KioskLayout,
): HTMLElement[] {
  const lines = [
    topRow(ui, route, sizes.control),
    ...aboutLines(ui, route),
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
  return [
    ...lines,
    levels,
    steps,
    div({ flex: 'none' }, 'Done clears this route from the screen.'),
  ];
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

/** The steps, cut into pages of the room they have: the page that is showing, and its paging. */
function fitSteps(
  ui: KioskControls,
  steps: HTMLElement,
  found: Found,
  sizes: KioskLayout['sizes'],
): void {
  const { mm, control } = ui;
  const line = sizes.font * KIOSK_LINE * ui.pxPerMm;
  const all = found.steps.map((parts) => {
    const el = div({ 'overflow-wrap': 'anywhere' });
    el.append(
      ...parts.map((part) =>
        'own' in part
          ? document.createTextNode(part.own)
          : mapText(part, NAME_MAX, { 'font-weight': '700' }),
      ),
    );
    return el;
  });
  steps.replaceChildren(...all);
  const counts = all.map((el) => Math.max(1, Math.round(el.offsetHeight / line)));
  const cutUp = () =>
    stepPages(counts, { room: steps.clientHeight + 0.5, line, gap: KIOSK.gap * ui.pxPerMm });
  let pages = cutUp();
  let page = 0;
  if (pages.length > 1) {
    const paging = ui.pagingRow(null, '', null, sizes.control);
    steps.before(paging);
    pages = cutUp();
    page = Math.min(found.stepsPage.page, pages.length - 1);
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
  steps.replaceChildren(
    ...(pages[page] ?? []).map(({ step, from, lines }, n) => {
      const window = div({
        height: px(lines * line),
        overflow: 'hidden',
        'margin-top': n === 0 ? '0' : mm(KIOSK.gap),
      });
      window.dataset['kiosk'] = 'step';
      const el = all[step];
      if (el !== undefined) {
        setStyles(el, { 'margin-top': px(-from * line) });
        window.append(el);
      }
      return window;
    }),
  );
}

/** The parts of Route that only measured text can settle, once its controls are on the page. */
export function fitRoute(
  ui: KioskControls,
  controls: HTMLElement,
  { route: found }: WayfindingKioskRouteView,
  { sizes }: KioskLayout,
): void {
  const levels = controls.querySelector<HTMLElement>('[data-kiosk="levels"]');
  const steps = controls.querySelector<HTMLElement>('[data-kiosk="steps"]');
  if (levels === null || steps === null || found === null) return;
  fitLevels(ui, levels, found, sizes.control);
  fitSteps(ui, steps, found, sizes);
}

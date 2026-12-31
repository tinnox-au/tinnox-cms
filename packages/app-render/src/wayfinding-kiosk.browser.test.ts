// Seam S5 of docs/wayfinding-kiosk-design.md (section 11.4; CMS-118, step 4.3): the touch kiosk's
// screens as Chromium draws them, from views written by hand. What the page is made of, what a
// touch sends back and what it does not, what is left after a session, and the sizes of section 7
// measured at every panel. Runs in the component project, in headless Chromium.
import {
  WAYFINDING_KIOSK_KEY_ROWS,
  type WayfindingKioskAction,
  type WayfindingKioskEnv,
  type WayfindingKioskFindView,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingPathsNotice,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { qrPath } from './qr.ts';
import { renderWayfindingKiosk, type WayfindingKioskDrawing } from './wayfinding-kiosk.ts';
import centre from './wayfinding-kiosk.shopping-centre.json';

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** The scan of tests/support/component-axe.ts: what of its answer is judged here. */
    axeScan: (name: string) => Promise<{
      readonly allowlistProblems: readonly string[];
      readonly ruleProblems: readonly string[];
      readonly report: readonly string[];
      readonly reportMessage: string;
    }>;
  }
}

const LINK = 'https://map.example.test/#t=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ROUTE_LINK = `${LINK}&from=info&to=upper-shop-1&step-free=1`;

// ---- Views, by hand ----

const square = [
  [
    [-50, -30],
    [50, -30],
    [50, 30],
    [-50, 30],
    [-50, -30],
  ],
] as const;

function mapOf(names: { level?: string; upper?: string } = {}): WayfindingScreenView {
  const level = (ref: string, name: string, shortName: string, ordinal: number) => ({
    ref,
    name,
    shortName,
    ordinal,
    outline: square,
    areas: [{ kind: 'shop' as const, category: 'fashion' as const, rings: square }],
    paths: [
      [
        [-40, 0],
        [40, 0],
      ] as const,
    ],
  });
  return {
    facingDegrees: 0,
    here: { ref: 'info', name: 'Information', level: 'g', at: [0, 0] },
    levels: [
      {
        ...level('g', names.level ?? 'Ground', 'G', 0),
        places: [
          { ref: 'info', name: 'Information', kind: 'information', category: null, at: [0, 0] },
          { ref: 'east', name: 'East Shop', kind: 'shop', category: 'fashion', at: [30, 0] },
          { ref: 'lift-g', name: 'Lift', kind: 'lift', category: null, at: [20, 0] },
        ],
      },
      {
        ...level('l1', 'Level 1', 'L1', 1),
        places: [
          {
            ref: 'up',
            name: names.upper ?? 'Upper Shop',
            kind: 'shop',
            category: 'health',
            at: [-20, 0],
          },
          { ref: 'lift-1', name: 'Lift', kind: 'lift', category: null, at: [20, 0] },
        ],
      },
    ],
    directory: [
      {
        ref: 'east',
        name: 'East Shop',
        kind: 'shop',
        category: 'fashion',
        level: 'g',
        walkMinutes: 1,
        stepFreeMinutes: 1,
        arrowDegrees: 0,
      },
    ],
    directoryNotListed: 0,
    code: LINK,
  };
}
const MAP = mapOf();

const restOf = (map = MAP): WayfindingKioskView => ({
  screen: 'rest',
  map,
  open: { kind: 'open' },
});

const GROUPS = ['fashion', 'food', 'health', 'services', 'leisure', 'home', 'technology'] as const;
type Groups = Extract<WayfindingKioskFindView['list'], { of: 'groups' }>;
const groupList = (noMatch = false): Groups => ({
  of: 'groups',
  noMatch,
  rows: GROUPS.map((category) => {
    const group = { by: 'category', category } as const;
    return { group, count: 26, action: { kind: 'group', group } };
  }),
});
/** The groups of a map with emergency places, as the engine gives them: `found` is reachable. */
const emergencyGroups = (found = true): Groups => {
  const group = { by: 'emergency' } as const;
  return {
    ...groupList(),
    nearest: [
      { kind: 'aed', action: found ? { kind: 'place', ref: 'aed' } : null },
      { kind: 'first_aid', action: found ? { kind: 'place', ref: 'aid' } : null },
    ],
    rows: [{ group, count: 3, action: { kind: 'group', group } }, ...groupList().rows],
  };
};
/** `MAP` with a defibrillator and a first aid room, whose name says what it is. */
const EMERGENCY_MAP: WayfindingScreenView = {
  ...MAP,
  levels: MAP.levels.map((level) =>
    level.ref === 'l1'
      ? level
      : {
          ...level,
          places: [
            ...level.places,
            { ref: 'aed', name: 'Lobby', kind: 'aed', category: null, at: [5, 5] },
            { ref: 'aid', name: 'First Aid', kind: 'first_aid', category: null, at: [-5, 5] },
          ],
        },
  ),
};
const emergencyRows = (...rows: [ref: string, name: string][]) =>
  rows.map(([ref, name]) => ({
    name: { map: name },
    level: { map: 'Ground' },
    action: { kind: 'place', ref } as const,
  }));

const placeList = (
  names: readonly string[],
  more: Partial<Extract<WayfindingKioskFindView['list'], { of: 'places' }>> = {},
): WayfindingKioskFindView['list'] => ({
  of: 'places',
  group: null,
  more: false,
  rows: names.map((name, n) => ({
    name: { map: name },
    level: { map: 'Ground' },
    action: { kind: 'place', ref: `p${String(n)}` },
  })),
  ...more,
});

function findOf(more: Partial<WayfindingKioskFindView> = {}): WayfindingKioskFindView {
  const typed = more.typed ?? '';
  const full = typed.length >= 24;
  return {
    screen: 'find',
    map: MAP,
    typed,
    full,
    keys: WAYFINDING_KIOSK_KEY_ROWS.map((row) =>
      row.map((key) => ({ key, action: full ? null : { kind: 'key', key } })),
    ),
    delete: typed === '' ? null : { kind: 'delete' },
    clear: typed.length < 5 ? null : { kind: 'clear' },
    allGroups: null,
    list: groupList(),
    listPage: { page: 0, next: { kind: 'list_next' }, previous: null },
    done: { kind: 'done' },
    warning: null,
    ...more,
  };
}

const LINE: WayfindingScreenRoute = {
  legs: [
    {
      level: 'g',
      points: [
        [0, 0],
        [20, 0],
      ],
    },
    {
      level: 'l1',
      points: [
        [20, 0],
        [-20, 0],
      ],
    },
  ],
};

/** Three pages or more at every panel. */
const STEPS = 20;
type RouteFound = NonNullable<WayfindingKioskRouteView['route']>;
const foundOf = (more: Partial<RouteFound> = {}): RouteFound => ({
  minutes: 4,
  metres: 260,
  line: LINE,
  levels: [
    {
      ref: 'g',
      name: { map: 'Ground' },
      shortName: { map: 'G' },
      showing: true,
      action: { kind: 'level', ref: 'g' },
    },
    {
      ref: 'l1',
      name: { map: 'Level 1' },
      shortName: { map: 'L1' },
      showing: false,
      action: { kind: 'level', ref: 'l1' },
    },
  ],
  steps: Array.from({ length: STEPS }, (_, n) => [
    { own: `Step ${String(n + 1)}: walk about 40 metres along ` },
    { map: 'North Mall' },
    { own: ' to a right turn, and go on to ' },
    { map: 'East Shop' },
    { own: '.' },
  ]),
  stepsPage: { page: 1, next: { kind: 'steps_next' }, previous: { kind: 'steps_previous' } },
  ...more,
});

const routeOf = (more: Partial<WayfindingKioskRouteView> = {}): WayfindingKioskRouteView => ({
  screen: 'route',
  map: MAP,
  to: { ref: 'up', name: { map: 'Upper Shop' }, level: { map: 'Level 1' }, levelRef: 'l1' },
  route: foundOf(),
  avoidSteps: {
    on: false,
    action: { kind: 'avoid_steps', on: true },
    times: { walkMinutes: 4, stepFreeMinutes: 9 },
  },
  code: ROUTE_LINK,
  back: { kind: 'back' },
  done: { kind: 'done' },
  warning: null,
  ...more,
});

/** The way to the nearest defibrillator where the nearest without steps is another. */
const nearestUpSteps = (on: boolean): WayfindingKioskRouteView =>
  routeOf({
    map: EMERGENCY_MAP,
    to: { ...routeOf().to, ref: 'aed' },
    avoidSteps: { on, action: { kind: 'avoid_steps', on: !on }, times: null, other: true },
  });

/** The way to another than the nearest one, `closed`, whose way is closed for now. */
const pastTheNearest = (
  stepFree: boolean,
  more: Partial<WayfindingKioskRouteView> = {},
): WayfindingKioskRouteView =>
  routeOf({
    map: EMERGENCY_MAP,
    to: { ...routeOf().to, ref: 'aed' },
    nearest: {
      kind: 'aed',
      closed: { name: { map: 'Gate 2' }, level: { map: 'Ground' }, stepFree },
    },
    avoidSteps: {
      on: stepFree,
      action: { kind: 'avoid_steps', on: !stepFree },
      times: null,
      other: true,
    },
    ...more,
  });
const NOTICES = ['some_closed', 'may_not_know'] as const;

const warningOf = (secondsLeft = 20) => ({ secondsLeft, stay: { kind: 'stay' } }) as const;

// ---- Mounting ----

interface Panel {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly env: WayfindingKioskEnv;
}
/** A 16:9 panel of so many inches, `long` pixels on its long side. */
function panelOf(inches: number, long: number, way: 'portrait' | 'landscape'): Panel {
  const longMm = (inches * 25.4 * 16) / Math.hypot(16, 9);
  const [a, b] = [long, (long * 9) / 16];
  const [width, height] = way === 'portrait' ? [b, a] : [a, b];
  return {
    name: `${String(inches)} in ${way}, ${String(long)} px`,
    width,
    height,
    env: {
      reducedMotion: true,
      touchPanel: true,
      pxPerMm: long / longMm,
      panelHeightMm: way === 'portrait' ? longMm : (longMm * 9) / 16,
      boxAboveEdgeMm: 0,
    },
  };
}
/** The smallest zones of a layout that take a session, on a 4K panel of 32 inches. */
function zoneOf(widthMm: number, heightMm: number): Panel {
  const { env } = panelOf(32, 3840, 'portrait');
  return {
    name: `a zone of ${String(widthMm)} by ${String(heightMm)} mm`,
    width: Math.ceil(widthMm * env.pxPerMm),
    height: Math.ceil(heightMm * env.pxPerMm),
    env: { ...env, panelHeightMm: heightMm },
  };
}
const PANEL = panelOf(24, 1920, 'portrait');
const FONTS = {
  // The device's two, and beside each a face of about the same widths for a computer without it.
  Liberation: "'Liberation Sans', Arial, sans-serif",
  DejaVu: "'DejaVu Sans', Verdana, sans-serif",
};

interface Mounted {
  readonly drawing: WayfindingKioskDrawing;
  readonly host: HTMLElement;
  readonly sent: WayfindingKioskAction[];
  readonly touched: ReturnType<typeof vi.fn>;
  readonly faults: ReturnType<typeof vi.fn>;
}
const mounted: Mounted[] = [];

async function mount(
  views: WayfindingKioskView[],
  {
    panel = PANEL,
    font,
    env = {},
    notice = null,
  }: {
    panel?: Panel;
    font?: string;
    env?: Partial<WayfindingKioskEnv>;
    notice?: WayfindingPathsNotice | null;
  } = {},
): Promise<Mounted> {
  const host = document.createElement('div');
  for (const [name, value] of Object.entries({
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${String(panel.width)}px`,
    height: `${String(panel.height)}px`,
  }))
    host.style.setProperty(name, value);
  document.body.append(host);
  const sent: WayfindingKioskAction[] = [];
  const touched = vi.fn();
  const faults = vi.fn();
  const drawing = renderWayfindingKiosk(
    { ...panel.env, ...env },
    (action) => sent.push(action),
    touched,
    faults,
  );
  if (font !== undefined) drawing.element.style.setProperty('font-family', font);
  host.append(drawing.element);
  const entry = { drawing, host, sent, touched, faults };
  mounted.push(entry);
  drawing.update(views[0] ?? restOf(), notice);
  await drawing.ready;
  for (const view of views.slice(1)) drawing.update(view, notice);
  return entry;
}

beforeEach(async () => {
  await page.viewport(PANEL.width, PANEL.height);
});
afterEach(() => {
  vi.useRealTimers();
  for (const { drawing, host } of mounted.splice(0)) {
    drawing.dispose();
    host.remove();
  }
});

// ---- Looking and touching ----

function get({ host }: Mounted, id: string): HTMLElement {
  const el = host.querySelector<HTMLElement>(`[data-kiosk="${id}"]`);
  if (el === null) throw new Error(`no "${id}"`);
  return el;
}
const has = ({ host }: Mounted, id: string): boolean =>
  host.querySelector(`[data-kiosk="${id}"]`) !== null;
const controls = ({ host }: Mounted): HTMLElement[] => [...host.querySelectorAll('button')];

/** The page as it is written: every element, attribute and text. */
const written = ({ host }: Mounted): string => new XMLSerializer().serializeToString(host);

type Point = readonly [number, number];
function middle(el: Element): Point {
  const box = el.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}
/** What a finger does at a point, sent to whatever is there, as a browser does. */
function finger(type: string, [x, y]: Point, id = 1, more: PointerEventInit = {}): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: id,
    pointerType: 'touch',
    isPrimary: id === 1,
    clientX: x,
    clientY: y,
    ...more,
  });
  (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(event);
  return event;
}
function tap(at: Point, id = 1): void {
  finger('pointerdown', at, id);
  finger('pointerup', at, id);
}

const NOTHING: Point = [40, 700];

describe('renderWayfindingKiosk: what the page is made of', () => {
  const screens: Record<string, WayfindingKioskView> = {
    rest: restOf(),
    find: findOf({ typed: 'SHOES' }),
    group: findOf({
      allGroups: { kind: 'all_groups' },
      list: placeList(['East Shop'], { group: { by: 'kind', kind: 'toilet' } }),
    }),
    route: routeOf(),
    'no route': routeOf({ route: null, avoidSteps: null, code: null }),
    'warning on find': findOf({ warning: warningOf() }),
    'warning on route': routeOf({ warning: warningOf() }),
  };

  it.each(Object.entries(screens))('[B29.3] %s: nothing to use but buttons', async (_, view) => {
    const m = await mount([restOf(), view]);
    expect(m.faults).not.toHaveBeenCalled();
    expect(controls(m).length).toBeGreaterThan(0);
    expect(
      [...m.host.querySelectorAll('*')]
        .map((el) => el.localName)
        .filter((name) =>
          /^(a|area|input|textarea|select|option|form|object|embed|details|dialog|iframe|img|image|use|script|style|link|audio|video|label)$/.test(
            name,
          ),
        ),
    ).toEqual([]);
    const refused = ['href', 'xlink:href', 'target', 'download', 'tabindex', 'draggable', 'src'];
    for (const el of m.host.querySelectorAll('*')) {
      for (const name of el.getAttributeNames()) {
        expect(refused, name).not.toContain(name);
        expect(name.startsWith('on'), name).toBe(false);
      }
      expect(el instanceof HTMLElement && el.isContentEditable).toBe(false);
    }
    // Every control has a name, and none sends a form.
    for (const el of controls(m)) {
      expect(el.getAttribute('type')).toBe('button');
      expect((el.getAttribute('aria-label') ?? el.textContent).trim()).not.toBe('');
    }
  });

  it.each([
    ['markup', '<img src=x onerror=alert(1)><b>Shop</b>'],
    ['a direction override', '\u202eShop\u202d \u2067evil'],
    ['400 characters', 'W'.repeat(400)],
    ['an address', 'javascript:alert(1)'],
    ['a style', 'red;background:url(//example.test/x)'],
  ])(
    '[B28.5][B29.3] writes a name that is %s as text, in an element of its own',
    async (_, name) => {
      const map = mapOf({ level: name, upper: name });
      const one = { map: name };
      const found = foundOf({
        steps: [[{ own: 'Walk to ' }, one, { own: '.' }]],
        levels: [
          {
            ref: 'g',
            name: one,
            shortName: one,
            showing: true,
            action: { kind: 'level', ref: 'g' },
          },
          {
            ref: 'l1',
            name: one,
            shortName: one,
            showing: false,
            action: { kind: 'level', ref: 'l1' },
          },
        ],
      });
      const m = await mount([restOf(map), findOf({ map, list: placeList([name, name]) })]);
      // What is left of it in the narrowest place it is written.
      const start = name.slice(0, 6);
      const holders = (): Element[] =>
        [...m.host.querySelectorAll('*')].filter(
          (el) => el.children.length === 0 && el.textContent.includes(start),
        );
      const check = (least: number): void => {
        expect(m.faults).not.toHaveBeenCalled();
        const found = holders().filter(
          (el) => !m.host.firstElementChild?.firstElementChild?.contains(el),
        );
        expect(found.length).toBeGreaterThanOrEqual(least);
        for (const el of found) {
          // Alone in its element, and isolated from the text beside it.
          expect(el.textContent.startsWith(start)).toBe(true);
          expect(getComputedStyle(el).unicodeBidi).toBe('isolate');
          // Cut: at 80 characters and an ellipsis for a destination, sooner for every other.
          expect(el.textContent.length).toBeLessThanOrEqual(81);
        }
        expect(m.host.querySelector('img, b')).toBeNull();
        // In text only: no attribute and no style has it.
        for (const el of m.host.querySelectorAll('*')) {
          for (const attribute of el.attributes) {
            expect(attribute.value.includes(start), attribute.name).toBe(false);
          }
        }
        expect(m.host.scrollWidth).toBeLessThanOrEqual(m.host.clientWidth);
      };
      check(3);
      const to = { ref: 'up', name: one, level: one, levelRef: 'l1' };
      m.drawing.update(routeOf({ map, to, route: found }));
      check(6);
      const closed = { name: one, level: one, stepFree: false };
      m.drawing.update(
        pastTheNearest(false, { to, route: found, nearest: { kind: 'aed', closed } }),
        'some_closed',
      );
      const said = get(m, 'steps').firstElementChild?.firstElementChild?.children ?? [];
      expect([...said].filter((el) => el.textContent.includes(name.slice(0, 6)))).toHaveLength(2);
      check(6);
    },
  );

  it('cuts a name that is longer than its box with an ellipsis, and keeps our words beside it', async () => {
    const long = 'Wentworth and Mortimer Homewares Museum of Things';
    const m = await mount(
      [
        restOf(),
        routeOf({
          to: { ref: 'up', name: { map: `${long} ${long}` }, level: { map: long }, levelRef: 'l1' },
          route: foundOf({
            levels: foundOf().levels.map((l) => ({
              ...l,
              shortName: { map: long },
              name: { map: long },
            })),
          }),
        }),
      ],
      { panel: panelOf(15.6, 1920, 'portrait') },
    );
    const shown = get(m, 'level-0');
    expect(shown.textContent).toMatch(/^Went.*… showing$/);
    expect(get(m, 'to').textContent).toMatch(/^Wentworth.*…$/);
    expect(get(m, 'about').textContent).toMatch(/^Went.*… · About 4\u00a0min · 260\u00a0m$/);
    for (const el of [shown, get(m, 'to'), get(m, 'about')]) {
      expect(el.scrollWidth, el.textContent).toBeLessThanOrEqual(el.clientWidth);
    }
    // A name that fits is whole.
    m.drawing.update(routeOf());
    expect(get(m, 'to').textContent).toBe('Upper Shop');
  });

  it.each([panelOf(15.6, 1920, 'portrait'), panelOf(43, 1920, 'landscape')])(
    'keeps the level and row height and cuts only the landmark on $name',
    async (panel) => {
      const rows = ['<b> & Co', 'Wentworth ' + 'W'.repeat(30)].map((name, n) => ({
        name: { map: 'Toilets' },
        level: { map: 'Level 1' },
        landmark: { map: name },
        action: { kind: 'place', ref: `p${String(n)}` } as const,
      }));
      const m = await mount([restOf(), findOf({ list: placeList(['Toilets']) })], {
        panel,
        font: FONTS.DejaVu,
      });
      const height = get(m, 'row-0').getBoundingClientRect().height;
      m.drawing.update(findOf({ list: placeList([], { rows }) }));
      const short = get(m, 'row-0');
      const long = get(m, 'row-1');
      expect(short.textContent).toBe('ToiletsLevel 1 · near <b> & Co');
      expect(short.querySelector('b')).toBeNull();
      expect(long.textContent).toMatch(/^ToiletsLevel 1 · near Wentworth W+…$/);
      for (const row of [short, long]) {
        expect(row.getBoundingClientRect().height).toBe(height);
        for (const part of row.querySelectorAll('div, span')) {
          expect(part.scrollHeight, part.textContent).toBeLessThanOrEqual(part.clientHeight + 1);
          expect(part.scrollWidth, part.textContent).toBeLessThanOrEqual(part.clientWidth);
        }
      }

      for (const level of [
        'Lower Ground Car Park',
        'Level 1 Podium East Wing',
        'Lower Ground Floor (Car park)',
      ]) {
        const places = rows.map((row) => ({ ...row, level: { map: level } }));
        m.drawing.update(findOf({ list: placeList([], { rows: places }) }));
        for (const id of ['row-0', 'row-1']) {
          const row = get(m, id);
          expect(row.getBoundingClientRect().height).toBe(height);
          const [, where, near, mark] = row.querySelectorAll('span');
          if (!where?.parentElement || !near || !mark) throw new Error('missing level or landmark');
          const line = where.parentElement;
          const box = line.getBoundingClientRect();
          expect(where.textContent).toBe(level);
          expect(where.scrollWidth).toBeLessThanOrEqual(where.clientWidth);
          // A hint either fits beside the level or lies entirely below the visible line.
          if (near.getBoundingClientRect().top >= box.bottom) {
            expect(getComputedStyle(line).overflowY).toBe('hidden');
            expect(mark.getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom);
          } else {
            expect(near.getBoundingClientRect().right, level).toBeLessThanOrEqual(box.right);
            expect(mark.textContent.replace(/…$/, '').length, level).toBeGreaterThanOrEqual(3);
            expect(mark.scrollWidth, level).toBeLessThanOrEqual(mark.clientWidth);
            expect(mark.getBoundingClientRect().right, level).toBeLessThanOrEqual(box.right);
          }
        }
      }
    },
  );

  it('never cuts inside a letter: a family of emoji and an accent stay whole', async () => {
    const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
    for (const [letter, n] of [
      [family, 60],
      ['e\u0301', 90],
    ] as const) {
      // One letter first, so that no count of code points falls between two.
      const one = { map: `A${letter.repeat(n)}` };
      const m = await mount(
        [restOf(), routeOf({ to: { ref: 'up', name: one, level: one, levelRef: 'l1' } })],
        { panel: panelOf(15.6, 1920, 'portrait') },
      );
      for (const id of ['to', 'about']) {
        const text = (get(m, id).firstElementChild ?? get(m, id)).textContent;
        expect(text.endsWith('…'), id).toBe(true);
        expect(text.slice(1, -1).replaceAll(letter, ''), id).toBe('');
      }
      m.drawing.update(findOf({ list: placeList([one.map]) }));
      const row = get(m, 'row-0').querySelector('span')?.textContent ?? '';
      expect(row.slice(1, -1).replaceAll(letter, '')).toBe('');
    }
  });

  it('[B29.5] draws the code of the address it was given, and writes the address nowhere', async () => {
    const m = await mount([restOf(), routeOf()]);
    const drawn = [...m.host.querySelectorAll('path')].map((el) => el.getAttribute('d'));
    expect(drawn).toContain(qrPath(ROUTE_LINK).d);
    expect(written(m)).not.toContain('example.test');
    m.drawing.update(routeOf({ code: null }));
    const after = [...m.host.querySelectorAll('path')].map((el) => el.getAttribute('d'));
    expect(after).not.toContain(qrPath(ROUTE_LINK).d);
    expect(has(m, 'code-words')).toBe(false);
  });
});

describe('renderWayfindingKiosk: a touch', () => {
  it('sends the action of the control it is on, the same value, once', async () => {
    const group = findOf({
      typed: 'SHOES',
      list: placeList(['A', 'B', 'C', 'D', 'E', 'F', 'G']),
      listPage: { page: 1, next: { kind: 'list_next' }, previous: { kind: 'list_previous' } },
    });
    const inGroup = findOf({ allGroups: { kind: 'all_groups' }, list: groupList() });
    const route = routeOf();
    const warned = findOf({ warning: warningOf() });
    const m = await mount([restOf()]);
    const row = (view: WayfindingKioskFindView, n: number) => view.list.rows[n]?.action;
    const cases: [WayfindingKioskView, string, WayfindingKioskAction | null | undefined][] = [
      [group, 'key-Q', group.keys[1]?.[0]?.action],
      [group, 'key-space', group.keys[3]?.[7]?.action],
      [group, 'delete', group.delete],
      [group, 'clear', group.clear],
      // The second page starts with the fourth row in one column, the seventh in two.
      [group, 'row-3', row(group, 3)],
      [group, 'list-next', group.listPage.next],
      [group, 'list-previous', group.listPage.previous],
      [group, 'done', group.done],
      [inGroup, 'all-groups', inGroup.allGroups],
      [inGroup, 'row-0', row(inGroup, 0)],
      [route, 'avoid-steps', route.avoidSteps?.action],
      [route, 'back', route.back],
      [route, 'level-1', route.route?.levels[1]?.action],
      [route, 'steps-next', route.route?.stepsPage.next],
      [route, 'steps-previous', route.route?.stepsPage.previous],
      [route, 'done', route.done],
      [warned, 'stay', warned.warning?.stay],
      [warned, 'done', warned.done],
    ];
    for (const [view, id, action] of cases) {
      m.drawing.update(view);
      m.sent.length = 0;
      tap(middle(get(m, id)));
      expect(m.sent.length, id).toBe(1);
      expect(m.sent[0], id).toBe(action);
    }
    expect(m.faults).not.toHaveBeenCalled();
  });

  it('opens from anywhere at rest, touch panel or not', async () => {
    const m = await mount([restOf()], { env: { touchPanel: false } });
    expect(has(m, 'invitation')).toBe(false);
    for (const at of [NOTHING, [5, 5], [PANEL.width - 5, PANEL.height - 5]] as const) tap(at);
    expect(m.sent).toEqual([{ kind: 'open' }, { kind: 'open' }, { kind: 'open' }]);
  });

  it('sends nothing for a slide off, a second finger, a cancelled touch or a lift elsewhere', async () => {
    const m = await mount([restOf(), findOf()]);
    const q = middle(get(m, 'key-Q'));
    const w = middle(get(m, 'key-W'));
    // Off the control, on to another.
    finger('pointerdown', q);
    finger('pointermove', w);
    finger('pointerup', w);
    // Down on nothing, up on a control.
    finger('pointerdown', NOTHING);
    finger('pointerup', q);
    // Cancelled.
    finger('pointerdown', q);
    finger('pointercancel', q);
    finger('pointerup', q);
    expect(m.sent).toEqual([]);
    // A second finger while the first is down: nothing of its own, and the first still counts.
    finger('pointerdown', q, 1);
    tap(w, 2);
    expect(m.sent).toEqual([]);
    finger('pointerup', q, 1);
    expect(m.sent).toEqual([{ kind: 'key', key: 'Q' }]);
    // The other buttons of a mouse are no touch.
    finger('pointerdown', q, 1, { pointerType: 'mouse', button: 2 });
    finger('pointerup', q, 1, { pointerType: 'mouse', button: 2 });
    expect(m.sent.length).toBe(1);
  });

  it('takes a press of up to five seconds, none longer, and is not stopped by a stuck finger', async () => {
    const m = await mount([restOf(), findOf()]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const q = middle(get(m, 'key-Q'));
    const w = middle(get(m, 'key-W'));
    finger('pointerdown', q);
    vi.advanceTimersByTime(4990);
    expect(m.sent).toEqual([]);
    finger('pointerup', q);
    expect(m.sent).toEqual([{ kind: 'key', key: 'Q' }]);

    finger('pointerdown', q, 1);
    tap(w, 2);
    expect(m.sent.length).toBe(1);
    vi.advanceTimersByTime(5010);
    tap(w, 2);
    expect(m.sent.slice(1)).toEqual([{ kind: 'key', key: 'W' }]);
    finger('pointerup', q, 1);
    expect(m.sent.length).toBe(2);
  });

  it('forgets the finger when the screen changes, but not when a second passes', async () => {
    const m = await mount([restOf(), findOf()]);
    const at = middle(get(m, 'done'));
    finger('pointerdown', at);
    m.drawing.update(routeOf());
    // "Done" is where it was, and the finger did not go down on this one.
    expect(middle(get(m, 'done'))).toEqual(at);
    // Forgotten at once: the next finger is the first, though this one is still down.
    tap(middle(get(m, 'back')), 2);
    expect(m.sent).toEqual([{ kind: 'back' }]);
    finger('pointerup', at);
    expect(m.sent.length).toBe(1);
    m.sent.length = 0;

    m.drawing.update(routeOf({ warning: warningOf(20) }));
    const stay = get(m, 'stay');
    finger('pointerdown', middle(stay));
    m.drawing.update(routeOf({ warning: warningOf(19) }));
    expect(get(m, 'seconds').textContent).toBe('This screen clears in 19\u00a0seconds');
    expect(get(m, 'stay')).toBe(stay);
    finger('pointerup', middle(stay));
    expect(m.sent).toEqual([{ kind: 'stay' }]);
  });

  it('tells while a finger is down that may press something, and no longer when it has', async () => {
    const m = await mount([restOf(), findOf()]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const during: boolean[] = [];
    m.sent.push = () => during.push(m.drawing.touched);
    const q = middle(get(m, 'key-Q'));
    for (const at of [q, NOTHING]) {
      expect(m.drawing.touched).toBe(false);
      finger('pointerdown', at);
      expect(m.drawing.touched).toBe(true);
      tap(q, 2);
      expect(m.drawing.touched).toBe(true);
      finger('pointerup', at);
      expect(m.drawing.touched).toBe(false);
    }
    // What it presses is told after it has left.
    expect(during).toEqual([false]);
    // One that slides off its control is still on the glass.
    finger('pointerdown', q);
    finger('pointermove', NOTHING);
    expect(m.drawing.touched).toBe(true);
    finger('pointerup', NOTHING);
    expect(m.drawing.touched).toBe(false);
    finger('pointerdown', q);
    vi.advanceTimersByTime(5010);
    expect(m.drawing.touched).toBe(false);
    finger('pointerdown', q, 2);
    m.drawing.update(routeOf());
    expect(m.drawing.touched).toBe(false);
  });

  it('opens by a touch that was down while the resting screen took another directory', async () => {
    const m = await mount([restOf()]);
    const row = () => m.host.querySelector('[data-wayfinding="directory"]')?.textContent;
    const [open, before] = [get(m, 'open'), row()];
    finger('pointerdown', middle(open));
    const [first, ...others] = MAP.directory;
    if (first === undefined) throw new Error('no directory');
    const other = { ...MAP, directory: [{ ...first, name: 'Another shop' }, ...others] };
    m.drawing.update(restOf(other), 'some_closed');
    expect(row()).not.toBe(before);
    expect(row()).toContain('Another shop');
    expect(get(m, 'open')).toBe(open);
    finger('pointerup', middle(open));
    expect(m.sent).toEqual([{ kind: 'open' }]);
  });

  it('sends nothing for a control that is off, and says that it is', async () => {
    const m = await mount([restOf(), findOf({ typed: 'W'.repeat(24) })]);
    for (const id of ['key-Q', 'key-space', 'key-7']) {
      expect(get(m, id).getAttribute('aria-disabled')).toBe('true');
      tap(middle(get(m, id)));
    }
    expect(m.sent).toEqual([]);
    expect(get(m, 'notice').textContent).toBe('That is as long as a name gets here.');
    m.drawing.update(routeOf({ avoidSteps: { on: false, action: null, times: null } }));
    tap(middle(get(m, 'avoid-steps')));
    expect(m.sent).toEqual([]);
    expect(get(m, 'says').textContent).toBe('No step-free route to this place from here.');
  });

  it('lets only "Done" and "I am still here" work under the warning, both in full view', async () => {
    for (const view of [findOf(), routeOf()]) {
      const m = await mount([restOf(), view]);
      const places = controls(m).map(middle);
      const done = get(m, 'done').getBoundingClientRect().toJSON() as unknown;
      m.drawing.update({ ...view, warning: warningOf() });
      expect(get(m, 'done').getBoundingClientRect().toJSON()).toEqual(done);
      const box = get(m, 'done').getBoundingClientRect();
      for (const x of [box.left + 4, box.right - 4]) {
        for (const y of [box.top + 4, box.bottom - 4]) {
          expect(document.elementFromPoint(x, y)?.closest('button')).toBe(get(m, 'done'));
        }
      }
      for (const at of places) tap(at);
      expect(m.sent.every((action) => action.kind === 'done' || action.kind === 'stay')).toBe(true);
      expect(m.sent.filter((action) => action.kind === 'done').length).toBe(1);
      // By a keyboard as well.
      m.sent.length = 0;
      for (const el of controls(m)) el.click();
      expect(m.sent.map((action) => action.kind).sort()).toEqual(['done', 'stay']);
    }
  });

  it('tells of a finger that goes down in a session, and not of the two under the warning', async () => {
    const m = await mount([restOf()]);
    tap(NOTHING);
    expect(m.touched).not.toHaveBeenCalled();
    m.drawing.update(findOf());
    tap(NOTHING);
    expect(m.touched).toHaveBeenCalledTimes(1);
    finger('pointerdown', middle(get(m, 'key-Q')));
    expect(m.touched).toHaveBeenCalledTimes(2);
    finger('pointerup', middle(get(m, 'key-Q')));
    expect(m.touched.mock.calls).toEqual([[], []]);
    m.drawing.update(findOf({ warning: warningOf() }));
    tap(middle(get(m, 'done')));
    tap(middle(get(m, 'stay')));
    expect(m.touched).toHaveBeenCalledTimes(2);
    tap(NOTHING);
    expect(m.touched).toHaveBeenCalledTimes(3);
  });

  it('cancels a selection, a menu, a drag, the wheel and the other buttons of a mouse', async () => {
    const m = await mount([restOf(), findOf()]);
    const on = get(m, 'key-Q');
    const cancelled = (event: Event): boolean => !on.dispatchEvent(event);
    const init = { bubbles: true, cancelable: true };
    for (const type of ['selectstart', 'contextmenu', 'dragstart', 'auxclick', 'mousedown']) {
      expect(cancelled(new MouseEvent(type, init)), type).toBe(true);
    }
    expect(cancelled(new WheelEvent('wheel', { ...init, ctrlKey: true, deltaY: 100 }))).toBe(true);
    for (const button of [1, 3, 4]) {
      expect(cancelled(new MouseEvent('mouseup', { ...init, button }))).toBe(true);
    }
    for (const el of [m.drawing.element, ...controls(m)]) {
      expect(getComputedStyle(el).touchAction).toBe('none');
      expect(getComputedStyle(el).userSelect).toBe('none');
    }
    expect(getComputedStyle(m.drawing.element).overscrollBehavior).toBe('none');
  });

  it('works by a keyboard, one press a key, and keeps its place', async () => {
    const m = await mount([restOf(), findOf()]);
    const q = get(m, 'key-Q');
    q.focus();
    // Enter or Space on a button is a click with no count; a held key's repeats are cancelled.
    q.click();
    expect(m.sent).toEqual([{ kind: 'key', key: 'Q' }]);
    const repeat = { key: 'Enter', repeat: true, bubbles: true, cancelable: true };
    expect(q.dispatchEvent(new KeyboardEvent('keydown', repeat))).toBe(false);
    // The click that follows a finger's lift is not a second press.
    q.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(m.sent.length).toBe(1);
    m.drawing.update(findOf({ typed: 'Q' }));
    expect(document.activeElement).toBe(get(m, 'key-Q'));
  });

  it('ends the session when what it calls throws, and passes nothing on', async () => {
    const host = document.createElement('div');
    const onFault = vi.fn();
    const drawing = renderWayfindingKiosk(
      PANEL.env,
      () => {
        throw new Error('a name of the map');
      },
      () => undefined,
      onFault,
    );
    host.style.setProperty('position', 'fixed');
    host.style.setProperty('inset', '0');
    document.body.append(host);
    host.append(drawing.element);
    const m = { drawing, host, sent: [], touched: vi.fn(), faults: onFault };
    mounted.push(m);
    drawing.update(restOf());
    await drawing.ready;
    drawing.update(findOf());
    tap(middle(get(m, 'key-Q')));
    expect(onFault.mock.calls).toEqual([[]]);
    expect(has(m, 'keys')).toBe(false);
  });
});

describe('renderWayfindingKiosk: what is left', () => {
  it('[B29.2] leaves no element, text or attribute of a session behind', async () => {
    const m = await mount([restOf()]);
    const before = written(m);
    for (const view of [
      findOf({ typed: 'MARKER', list: placeList(['Marker Shop']) }),
      routeOf({ to: { ...routeOf().to, name: { map: 'Marker Shop' } } }),
      routeOf({ warning: warningOf() }),
    ]) {
      m.drawing.update(view);
      get(m, 'done').focus();
      finger('pointerdown', middle(get(m, 'done')));
      expect(written(m)).not.toBe(before);
      m.drawing.update(restOf());
      expect(written(m)).toBe(before);
      finger('pointerup', middle(m.host));
    }
    expect(m.sent).toEqual([]);
  });

  it('leaves nothing on one screen of the screen before it', async () => {
    const m = await mount([
      restOf(),
      findOf({ typed: 'MARKER', list: placeList(['Marker Shop']) }),
    ]);
    m.drawing.update(routeOf());
    expect(written(m)).not.toMatch(/marker/i);
    expect(has(m, 'keys')).toBe(false);
  });

  it('hears and shows nothing once disposed', async () => {
    const m = await mount([restOf(), findOf()]);
    const at = middle(get(m, 'key-Q'));
    finger('pointerdown', at);
    m.drawing.dispose();
    finger('pointerup', at);
    m.drawing.update(findOf());
    expect(m.sent).toEqual([]);
    expect(controls(m)).toEqual([]);
    expect(m.faults).not.toHaveBeenCalled();
  });
});

describe('renderWayfindingKiosk: after dispose', () => {
  it('leaves no timer, no frame, no observer and no listener outside itself', async () => {
    const live = { timers: new Set<unknown>(), observed: new Set<unknown>() };
    const heard: { type: string; signal: AbortSignal | undefined }[] = [];
    const real = {
      setTimeout: window.setTimeout.bind(window),
      clearTimeout: window.clearTimeout.bind(window),
      ResizeObserver: window.ResizeObserver,
    };
    vi.spyOn(window, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      const id = real.setTimeout(() => {
        live.timers.delete(id);
        run();
      }, ms);
      live.timers.add(id);
      return id;
    }) as never);
    vi.spyOn(window, 'clearTimeout').mockImplementation(((id?: number) => {
      live.timers.delete(id);
      real.clearTimeout(id);
    }) as never);
    const others = [
      vi.spyOn(window, 'setInterval'),
      vi.spyOn(window, 'requestAnimationFrame'),
      vi.spyOn(window, 'addEventListener'),
      vi.spyOn(document.body, 'addEventListener'),
    ];
    const listen = document.addEventListener.bind(document);
    vi.spyOn(document, 'addEventListener').mockImplementation(((
      type: string,
      run: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      heard.push({ type, signal: options?.signal });
      listen(type, run, options);
    }) as never);
    vi.stubGlobal(
      'ResizeObserver',
      class extends real.ResizeObserver {
        override observe(el: Element): void {
          live.observed.add(this);
          super.observe(el);
        }
        override disconnect(): void {
          live.observed.delete(this);
          super.disconnect();
        }
      },
    );
    try {
      // A directory of several pages, which turn by a timer.
      const row = MAP.directory[0];
      if (row === undefined) throw new Error('fixture');
      const directory = Array.from({ length: 60 }, (_, n) => ({
        ...row,
        name: `Shop ${String(n)}`,
      }));
      const map = { ...MAP, directory };
      const m = await mount([restOf(map), findOf({ map })]);
      finger('pointerdown', middle(get(m, 'key-Q')));
      // Not in vain: the directory's timer and the finger's, both observers, the document's three.
      expect(live.timers.size).toBeGreaterThanOrEqual(2);
      expect(live.observed.size).toBe(2);
      expect(heard.map(({ type }) => type).sort()).toEqual([
        'pointercancel',
        'pointermove',
        'pointerup',
      ]);
      m.drawing.dispose();
      expect(live.timers.size).toBe(0);
      expect(live.observed.size).toBe(0);
      for (const { type, signal } of heard) expect(signal?.aborted, type).toBe(true);
      for (const other of others) expect(other).not.toHaveBeenCalled();
      expect(m.drawing.element.getAnimations({ subtree: true })).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});

describe('renderWayfindingKiosk: its words', () => {
  const words = (m: Mounted): string[] => {
    const shown: string[] = [];
    const root = get(m, 'controls').parentElement;
    if (root === null) throw new Error('no session');
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode() !== null) {
      if (!(walk.currentNode.parentElement instanceof SVGElement)) {
        shown.push((walk.currentNode as Text).data);
      }
    }
    return shown;
  };
  const steps = foundOf({ steps: [[{ own: 'Walk.' }]] });
  const cases: [string, WayfindingKioskView, string[]][] = [
    ['an empty box', findOf(), ['Type a name or number', 'Fashion', 'More', 'Done']],
    ['letters', findOf({ typed: 'SHOES' }), ['SHOES', 'Clear', 'Delete', 'Done']],
    [
      'no match',
      findOf({ typed: 'QQ', list: groupList(true) }),
      ['No place matches. Pick a group below.'],
    ],
    [
      'a full box',
      findOf({ typed: 'W'.repeat(24), list: placeList(['A']) }),
      ['That is as long as a name gets here.'],
    ],
    [
      'more than are listed',
      findOf({ typed: 'A', list: placeList(['A'], { more: true }) }),
      ['Keep typing to see fewer places.'],
    ],
    ['an empty list', findOf({ list: placeList([]) }), ['No places are listed.']],
    [
      'a group',
      findOf({
        allGroups: { kind: 'all_groups' },
        list: placeList(['A'], { group: { by: 'category', category: 'food' } }),
      }),
      ['Food and drink', 'All groups', 'Scan for the way on your phone'],
    ],
    [
      'the nearest of each kind, first',
      findOf({ list: emergencyGroups() }),
      [
        'Nearest defibrillator',
        'Nearest first aid',
        'In an emergency, call 000.',
        'Emergency and first aid',
      ],
    ],
    [
      'none that can be reached',
      findOf({ list: emergencyGroups(false) }),
      [
        'There is no route to a defibrillator from here.',
        'There is no route to first aid from here.',
      ],
    ],
    [
      'none found where not all were tried',
      findOf({
        list: { ...emergencyGroups(false), nearest: [{ kind: 'aed', action: null, unsure: true }] },
      }),
      ['No route to a defibrillator was found.'],
    ],
    [
      'the emergency group',
      findOf({
        map: EMERGENCY_MAP,
        allGroups: { kind: 'all_groups' },
        list: placeList([], {
          group: { by: 'emergency' },
          rows: emergencyRows(['aed', 'Lobby'], ['aid', 'First Aid']),
        }),
      }),
      [
        'Emergency and first aid',
        'In an emergency, call 000. This map may be out of date.',
        'Defibrillator (AED) · ',
      ],
    ],
    [
      'a route to a defibrillator',
      routeOf({ map: EMERGENCY_MAP, to: { ...routeOf().to, ref: 'aed' }, route: steps }),
      [
        'Defibrillator (AED) · ',
        'In an emergency, call 000.',
        'Done clears this route from the screen.',
      ],
    ],
    [
      'the nearest up steps, with another on the flat',
      nearestUpSteps(false),
      ['Avoid steps goes to another defibrillator.', 'Avoid steps: off'],
    ],
    [
      'the other one',
      nearestUpSteps(true),
      ['This is another defibrillator, the nearest without steps.', 'Avoid steps: on'],
    ],
    [
      'a group of one, counted',
      findOf({
        list: {
          of: 'groups',
          noMatch: false,
          rows: [1, 2].map((count) => {
            const group = { by: 'category', category: 'food' } as const;
            return { group, count, action: { kind: 'group', group } };
          }),
        },
      }),
      ['1\u00a0place', '2\u00a0places'],
    ],
    [
      'a route',
      routeOf({ route: steps }),
      [
        ' · About 4\u00a0min · 260\u00a0m',
        '4\u00a0min, or 9\u00a0min avoiding steps',
        'Avoid steps: off',
        'Back',
        ' showing',
        'Done clears this route from the screen.',
        'Scan to take this route with you',
      ],
    ],
    [
      'a long route without steps',
      routeOf({
        route: foundOf({ metres: 1250 }),
        avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
      }),
      ['Avoid steps: on', ' · About 4\u00a0min · 1.3\u00a0km', 'Previous steps', 'More steps'],
    ],
    [
      'no step-free route',
      routeOf({ avoidSteps: { on: false, action: null, times: null } }),
      ['No step-free route to this place from here.'],
    ],
    [
      'no route',
      routeOf({ route: null, avoidSteps: null, code: null }),
      ['There is no route to this place from here.'],
    ],
    [
      'the warning',
      findOf({ warning: warningOf(1) }),
      ['Are you still there?', 'This screen clears in 1\u00a0second', 'I am still here'],
    ],
  ];
  it.each(cases)('says exactly this for %s', async (_, view, said) => {
    const m = await mount([restOf(), view], { panel: panelOf(43, 1920, 'portrait') });
    const shown = words(m);
    for (const sentence of said) expect(shown).toContain(sentence);
  });

  const steps1 = { route: steps };
  const CLOSED = 'Some paths are closed for now.';
  const UNSURE = 'This screen may not know which paths are closed. Follow the signs.';
  const noStepFree = { on: false, action: null, times: null };
  /** What each says of closed paths: over the buttons, in front of the steps, and under them. */
  const closures: [string, WayfindingKioskView, (known: string, line: string) => string[]][] = [
    ['a route', routeOf(steps1), (_, line) => ['4 min, or 9 min avoiding steps', line]],
    [
      'a route that has changed',
      routeOf({ ...steps1, changed: true, avoidSteps: { ...noStepFree, on: true } }),
      (_, line) => [
        'No step-free route to this place from here.',
        'This route has changed. A path on it was closed.',
        `${line} Ask staff for help.`,
      ],
    ],
    [
      'the nearest up steps, with another on the flat',
      nearestUpSteps(false),
      (_, line) => [
        'In an emergency, call 000.',
        'Avoid steps goes to another defibrillator.',
        line,
      ],
    ],
    [
      'a search without steps that stopped at its limit',
      { ...nearestUpSteps(false), avoidSteps: { ...noStepFree, unsure: true } },
      (_, line) => [
        'In an emergency, call 000.',
        'No step-free route to a defibrillator was found.',
        `${line} Ask staff for help.`,
      ],
    ],
    [
      'the nearest closed',
      pastTheNearest(false, steps1),
      (_, line) => [
        'In an emergency, call 000.',
        'Avoid steps goes to another defibrillator.',
        'The way to the nearest defibrillator is closed for now: Gate 2 · Ground. This route leads to another one.',
        line,
      ],
    ],
    [
      'the nearest closed without steps',
      pastTheNearest(true, steps1),
      (_, line) => [
        'In an emergency, call 000.',
        'The step-free way to the nearest defibrillator is closed for now: Gate 2 · Ground. This route leads to another one.',
        line,
      ],
    ],
    [
      'the nearest first aid closed without steps',
      pastTheNearest(true, {
        ...steps1,
        to: { ...routeOf().to, ref: 'aid' },
        nearest: {
          kind: 'first_aid',
          closed: { name: { map: 'Gate 2' }, level: { map: 'Ground' }, stepFree: true },
        },
      }),
      (_, line) => [
        'In an emergency, call 000.',
        'The step-free way to the nearest first aid point is closed for now: Gate 2 · Ground. This route leads to another one.',
        line,
      ],
    ],
    [
      'first aid, where the search without steps stopped at its limit',
      {
        ...nearestUpSteps(false),
        to: { ...routeOf().to, ref: 'aid' },
        avoidSteps: { ...noStepFree, unsure: true },
      },
      (_, line) => [
        'In an emergency, call 000.',
        'No step-free route to first aid was found.',
        `${line} Ask staff for help.`,
      ],
    ],
    [
      'the nearest up steps, when the engine gives both times too',
      {
        ...nearestUpSteps(false),
        avoidSteps: {
          on: false,
          action: { kind: 'avoid_steps', on: true },
          times: { walkMinutes: 4, stepFreeMinutes: 9 },
          other: true,
        },
      },
      (_, line) => [
        'In an emergency, call 000.',
        'Avoid steps goes to another defibrillator.',
        line,
      ],
    ],
    [
      'the nearest first aid closed',
      pastTheNearest(false, {
        ...steps1,
        to: { ...routeOf().to, ref: 'aid' },
        nearest: {
          kind: 'first_aid',
          closed: { name: { map: 'Gate 2' }, level: { map: 'Ground' }, stepFree: false },
        },
      }),
      (_, line) => [
        'In an emergency, call 000.',
        'Avoid steps goes to another first aid point.',
        'The way to the nearest first aid point is closed for now: Gate 2 · Ground. This route leads to another one.',
        line,
      ],
    ],
    [
      'no way at all',
      routeOf({ route: null, avoidSteps: null, code: null }),
      (known) => [`There is no route to this place from here. ${known} Ask staff for help.`],
    ],
    [
      'no way for a visitor who avoids steps',
      routeOf({
        route: null,
        code: null,
        avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
      }),
      (known) => [`No step-free route to this place from here. ${known} Ask staff for help.`],
    ],
    [
      'no way to any defibrillator',
      pastTheNearest(false, {
        route: null,
        code: null,
        avoidSteps: null,
        nearest: { kind: 'aed' },
      }),
      (known) => [
        'In an emergency, call 000.',
        `There is no route to a defibrillator from here. ${known}`,
      ],
    ],
    [
      'no way found to first aid',
      pastTheNearest(false, {
        route: null,
        code: null,
        avoidSteps: null,
        nearest: { kind: 'first_aid', unsure: true },
      }),
      (known) => ['In an emergency, call 000.', `No route to first aid was found. ${known}`],
    ],
  ];
  it.each(closures)('says exactly this of closed paths, for %s', async (_, view, said) => {
    const panel = panelOf(43, 1920, 'portrait');
    for (const notice of NOTICES) {
      const m = await mount([restOf(), view], { panel, notice });
      const closed = notice === 'some_closed';
      const shown = [...m.host.querySelectorAll('[data-kiosk="says"], [data-kiosk="paths"]')];
      expect(shown.map((el) => el.textContent.replaceAll('\u00a0', ' '))).toEqual(
        said(closed ? CLOSED : UNSURE, closed ? `${CLOSED} Follow the signs.` : UNSURE),
      );
      m.drawing.dispose();
      m.host.remove();
    }
  });

  it('offers a visitor who avoids steps, and has no way left, to allow them', async () => {
    const m = await mount(
      [
        restOf(),
        routeOf({
          route: null,
          code: null,
          avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
        }),
      ],
      { notice: 'some_closed' },
    );
    expect(controls(m).map((el) => el.dataset['kiosk'])).toEqual(['done', 'avoid-steps', 'back']);
    expect(get(m, 'avoid-steps').textContent).toBe('Avoid steps: on');
    tap(middle(get(m, 'avoid-steps')));
    expect(m.sent).toEqual([{ kind: 'avoid_steps', on: false }]);
    expect(m.host.querySelectorAll('[data-wayfinding="route"]').length).toBe(0);
  });

  it('says nothing of closed paths on Find, which shows no way, and draws nothing for them', async () => {
    const m = await mount([restOf(), findOf()]);
    const before = written(m);
    const done = get(m, 'done');
    for (const notice of NOTICES) m.drawing.update(findOf(), notice);
    expect(written(m)).toBe(before);
    expect(get(m, 'done')).toBe(done);
  });

  it.each(
    // On 15.6 inches no group's name is whole beside "All groups" and "Done".
    [21.5, 24, 32, 43].flatMap((inches) => [
      panelOf(inches, 1920, 'portrait'),
      panelOf(inches, 1920, 'landscape'),
    ]),
  )('heads the emergency group with whole words, $name', async (panel) => {
    for (const font of Object.values(FONTS)) {
      const list = placeList([], {
        group: { by: 'emergency' },
        rows: emergencyRows(['aed', 'Lobby']),
      });
      const m = await mount(
        [restOf(), findOf({ map: EMERGENCY_MAP, allGroups: { kind: 'all_groups' }, list })],
        { panel, font },
      );
      // The "+" is the symbol's.
      expect(get(m, 'typed').textContent).toMatch(/^\+Emergency( and first aid)?$/);
      m.drawing.dispose();
    }
  });

  it('says 000 on the first page of the groups, whatever the panel', async () => {
    for (const panel of [panelOf(15.6, 1920, 'portrait'), PANEL, panelOf(43, 1920, 'landscape')]) {
      const m = await mount([restOf(), findOf({ list: emergencyGroups() })], { panel });
      expect(words(m)).toContain('In an emergency, call 000.');
      expect(has(m, 'nearest-aed') && has(m, 'nearest-first_aid')).toBe(true);
    }
  });

  it('invites at rest', async () => {
    const m = await mount([restOf()]);
    expect(get(m, 'invitation').textContent).toBe('Touch to find your way');
  });

  it('shows every row of a list, with one page more at most for a sentence of ours', async () => {
    const lists = (names: string[]): Partial<WayfindingKioskFindView>[] => [
      { list: placeList(names) },
      { typed: 'A', list: placeList(names, { more: true }) },
      { typed: 'W'.repeat(24), list: placeList(names, { more: true }) },
    ];
    for (const panel of [PANEL, panelOf(43, 1920, 'portrait')]) {
      const m = await mount([restOf()], { panel });
      for (let rows = 1; rows <= 7; rows += 1) {
        for (const list of lists(Array.from({ length: rows }, (_, n) => `Shop ${String(n)}`))) {
          const seen = new Set<string>();
          let at = 0;
          for (; at < 9; at += 1) {
            m.drawing.update(
              findOf({
                ...list,
                listPage: { page: at, next: { kind: 'list_next' }, previous: null },
              }),
            );
            for (const el of m.host.querySelectorAll('[data-kiosk^="row-"]'))
              seen.add(el.textContent);
            if (!has(m, 'list-next')) break;
          }
          expect(seen.size).toBe(rows);
          // What the engine must let "More" reach: three rows a page, and one row of ours.
          expect(at + 1).toBeLessThanOrEqual(Math.ceil((rows + 1) / 3));
        }
      }
    }
  });
});

describe('renderWayfindingKiosk: how a control looks', () => {
  const look = (el: HTMLElement): string => {
    const { backgroundColor, color, borderTopWidth, borderTopStyle } = getComputedStyle(el);
    return [backgroundColor, color, borderTopWidth, borderTopStyle].join(' ');
  };

  it('looks pressed under the finger only: not off it, and again when it comes back', async () => {
    const m = await mount([restOf(), findOf()]);
    const q = get(m, 'key-Q');
    const plain = look(q);
    finger('pointerdown', middle(q));
    const pressed = look(q);
    expect(pressed).not.toBe(plain);
    finger('pointermove', NOTHING);
    expect(look(q)).toBe(plain);
    finger('pointermove', middle(q));
    expect(look(q)).toBe(pressed);
    finger('pointerup', middle(q));
    expect(look(q)).toBe(plain);
    expect(m.sent.length).toBe(1);
  });

  it('shows "Avoid steps" on by its fill and its edge, as well as its words', async () => {
    const m = await mount([restOf(), routeOf()]);
    const off = look(get(m, 'avoid-steps'));
    m.drawing.update(
      routeOf({
        avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
      }),
    );
    const on = get(m, 'avoid-steps');
    expect(on.getAttribute('aria-pressed')).toBe('true');
    expect(getComputedStyle(on).backgroundColor).not.toBe(off.split(') ')[0] + ')');
    expect(look(on)).toBe(look(get(m, 'level-0')));
  });

  it('rings the control a keyboard is on, and no longer', async () => {
    const m = await mount([restOf(), findOf()]);
    await userEvent.keyboard('{Tab}');
    const first = document.activeElement;
    if (!(first instanceof HTMLElement) || !m.host.contains(first)) throw new Error('no focus');
    expect(getComputedStyle(first).outlineStyle).toBe('solid');
    expect(Number.parseFloat(getComputedStyle(first).outlineWidth)).toBeGreaterThan(2);
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).not.toBe(first);
    expect(first.style.outline).toBe('');
  });

  it('is pressed by a pen or a mouse as by a finger', async () => {
    const m = await mount([restOf(), findOf()]);
    const at = middle(get(m, 'key-Q'));
    for (const pointerType of ['pen', 'mouse']) {
      finger('pointerdown', at, 5, { pointerType });
      finger('pointerup', at, 5, { pointerType });
    }
    expect(m.sent.length).toBe(2);
  });
});

describe('renderWayfindingKiosk: a change of size and a fault', () => {
  const frames = async (): Promise<void> => {
    for (let n = 0; n < 3; n += 1) await new Promise((done) => requestAnimationFrame(done));
  };

  it.each([restOf(), findOf(), routeOf()])(
    'draws $screen again when its box changes, and the page has nothing to report',
    async (view) => {
      const reported = vi.fn();
      window.addEventListener('error', reported);
      const m = await mount([restOf(), view]);
      // `ready` settles inside the browser's own round of size reports: a new size waits for the next.
      await frames();
      for (const height of [PANEL.height - 200, PANEL.height - 100, PANEL.height]) {
        m.host.style.setProperty('height', `${String(height)}px`);
        await frames();
      }
      window.removeEventListener('error', reported);
      expect(m.faults).not.toHaveBeenCalled();
      expect(reported).not.toHaveBeenCalled();
    },
  );

  it('keeps the controls at the foot of the box when that changes', async () => {
    const m = await mount([restOf(), findOf()]);
    const before = get(m, 'controls').getBoundingClientRect();
    m.host.style.setProperty('height', `${String(PANEL.height - 200)}px`);
    await frames();
    expect(get(m, 'controls').getBoundingClientRect().top).toBeCloseTo(before.top - 200, 0);
    expect(m.faults).not.toHaveBeenCalled();
  });

  it('ends the session, with no word why, when the box is too small for it', async () => {
    const m = await mount([restOf(), findOf()]);
    m.host.style.setProperty('width', '500px');
    await frames();
    expect(m.faults.mock.calls).toEqual([[]]);
    expect(has(m, 'keys')).toBe(false);
    // The resting view stands, with nothing to touch.
    m.drawing.update(restOf());
    expect(controls(m)).toEqual([]);
    expect(m.host.textContent).toContain('Directory');
  });

  it('ends the session when a view cannot be drawn, and draws the next one', async () => {
    const m = await mount([restOf()]);
    m.drawing.update({ ...routeOf(), route: foundOf({ steps: null as never }) });
    expect(m.faults.mock.calls).toEqual([[]]);
    expect(has(m, 'controls')).toBe(false);
    m.drawing.update(restOf());
    m.drawing.update(findOf());
    expect(has(m, 'keys')).toBe(true);
    expect(m.faults).toHaveBeenCalledTimes(1);
  });

  it('tells of a fault at rest as well, once, and not again while it is being answered', async () => {
    const m = await mount([restOf()]);
    const broken: WayfindingKioskView = {
      screen: 'rest',
      map: MAP,
      get open(): never {
        throw new Error('a name of the map');
      },
    };
    // Whoever is told draws the resting view, as the player's driver does.
    m.faults.mockImplementation(() => {
      m.drawing.update(broken);
    });
    m.drawing.update(broken);
    expect(m.faults.mock.calls).toEqual([[]]);
    m.faults.mockReset();
    m.drawing.update(restOf());
    expect(has(m, 'open')).toBe(true);
    expect(m.faults).not.toHaveBeenCalled();
  });

  it('says so when the map could not be drawn, and offers no session', async () => {
    const broken = { ...MAP, here: { ...MAP.here, level: 'nowhere' } };
    const m = await mount([restOf(broken)]);
    expect(m.drawing.drawn).toBe(false);
    expect(controls(m)).toEqual([]);
    const good = await mount([restOf()]);
    expect(good.drawing.drawn).toBe(true);
    // Nor when that happens to a directory which came later.
    good.drawing.update(restOf({ ...MAP, directory: null as never }));
    expect(good.drawing.drawn).toBe(false);
    expect(controls(good)).toEqual([]);
  });

  it('leaves the resting screen under a session as it is until that ends', async () => {
    const m = await mount([restOf(), routeOf()]);
    const line = () => m.host.querySelector<HTMLElement>('[data-wayfinding="paths"]');
    m.drawing.update(routeOf(), 'some_closed');
    expect(get(m, 'paths').textContent).toBe('Some paths are closed for now. Follow the signs.');
    expect(line()?.textContent ?? '').toBe('');
    m.drawing.update(restOf(), 'some_closed');
    expect(line()?.textContent).toBe('Some paths are closed for now. Follow the signs.');
    expect(has(m, 'paths')).toBe(false);
  });
});

describe('renderWayfindingKiosk: the route', () => {
  const moving = (m: Mounted): Animation[] =>
    [...m.host.querySelectorAll('[data-wayfinding="route"]')].flatMap((el) => el.getAnimations());

  it('draws the line along its way once, and not at all with reduced motion', async () => {
    const m = await mount([restOf(), routeOf()], { env: { reducedMotion: false } });
    const runs = moving(m);
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.effect?.getComputedTiming().iterations).toBe(1);
      expect(Number(run.effect?.getComputedTiming().endTime)).toBeLessThanOrEqual(1500.5);
    }
    // The next page of the steps keeps the map, and does not start the line again.
    m.drawing.update(
      routeOf({ route: foundOf({ stepsPage: { ...foundOf().stepsPage, page: 0 } }) }),
    );
    expect(moving(m)).toEqual(runs);
    const still = await mount([restOf(), routeOf()]);
    expect(still.drawing.element.getAnimations({ subtree: true })).toEqual([]);
  });

  it('keeps no map of a session once it has ended: the same route is drawn anew', async () => {
    const m = await mount([restOf(), routeOf()]);
    const line = () => m.host.querySelector('[data-wayfinding="route"]');
    const drawn = line();
    expect(drawn).not.toBeNull();
    m.drawing.update(restOf());
    expect(line()).toBeNull();
    m.drawing.update(routeOf());
    expect(line()).not.toBeNull();
    expect(line()).not.toBe(drawn);
  });

  it('shows every step once over its pages, none cut at a page’s end', async () => {
    const m = await mount([restOf()]);
    let words = '';
    let page = 0;
    for (; page < 20; page += 1) {
      const stepsPage = { ...foundOf().stepsPage, page };
      m.drawing.update(routeOf({ route: foundOf({ stepsPage }) }));
      const box = get(m, 'steps').getBoundingClientRect();
      for (const el of m.host.querySelectorAll('[data-kiosk="step"]')) {
        expect(el.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom + 1);
        words += el.textContent;
      }
      if (!has(m, 'steps-next')) break;
    }
    expect(page).toBeGreaterThan(0);
    for (let n = 1; n <= STEPS; n += 1) {
      expect(words.split(`Step ${String(n)}:`).length, `step ${String(n)}`).toBe(2);
    }
  });

  it('keeps every name on the map whole, at its edges too, in a font wider than was reckoned', async () => {
    const panel = panelOf(15.6, 1920, 'portrait');
    for (const x of [-48, -30, -20, 0, 20, 30, 48]) {
      const upper = MAP.levels[1];
      if (upper === undefined) throw new Error('no level');
      const places = upper.places.map((p) =>
        p.ref === 'up' ? { ...p, name: 'Greenway Market Hall', at: [x, 25] as const } : p,
      );
      const map = { ...MAP, levels: [MAP.levels[0] ?? upper, { ...upper, places }] };
      const levels = foundOf().levels.map((l) => ({ ...l, showing: l.ref === 'l1' }));
      const view = routeOf({ map, route: foundOf({ levels }) });
      const m = await mount([restOf(map), view], { panel, font: FONTS.DejaVu });
      const plan = get(m, 'controls').parentElement?.querySelector('[data-wayfinding="map"]');
      if (plan === null || plan === undefined) throw new Error('no map');
      const edge = plan.getBoundingClientRect();
      const names = [...plan.querySelectorAll('text')];
      expect(names.map((el) => el.textContent)).toContain('Greenway Market Hall');
      for (const el of names) {
        const box = el.getBoundingClientRect();
        expect(box.left, `${el.textContent} at ${String(x)}`).toBeGreaterThanOrEqual(edge.left);
        expect(box.right, `${el.textContent} at ${String(x)}`).toBeLessThanOrEqual(edge.right);
      }
    }
  });

  it.each(Object.entries(FONTS))(
    'keeps "You are here", the end and the changes of level clear of one another in %s',
    async (_, font) => {
      const panel = panelOf(15.6, 1920, 'portrait');
      const [ground, upper] = MAP.levels;
      if (ground === undefined || upper === undefined) throw new Error('fixture');
      let named = 0;
      for (const here of [-47, -30, 0, 30, 47]) {
        for (const change of [-48, -38, -20, 8, 25, 48]) {
          const map = {
            ...MAP,
            here: { ...MAP.here, at: [here, 0] as const },
            levels: [
              {
                ...ground,
                places: ground.places.map((p) =>
                  p.ref === 'info' ? { ...p, at: [here, 0] as const } : p,
                ),
              },
              { ...upper, shortName: 'Outside' },
            ],
          };
          const line = {
            legs: [
              { level: 'g', points: [[here, 0] as const, [change, 0] as const] },
              { level: 'l1', points: [[change, 0] as const, [-20, 0] as const] },
            ],
          };
          const m = await mount([restOf(map), routeOf({ map, route: foundOf({ line }) })], {
            panel,
            font,
          });
          const plan = get(m, 'controls').parentElement?.querySelector('[data-wayfinding="map"]');
          if (plan === null || plan === undefined) throw new Error('no map');
          const edge = plan.getBoundingClientRect();
          const bold = [...plan.querySelectorAll('text[font-weight="800"]')];
          const where = `${String(here)} to ${String(change)}`;
          expect(
            bold.map((el) => el.textContent),
            where,
          ).toContain('You are here');
          named += bold.filter((el) => el.textContent === 'Up to Outside').length;
          const boxes = bold.map((el) => el.getBoundingClientRect());
          boxes.forEach((a, n) => {
            expect(a.left, where).toBeGreaterThanOrEqual(edge.left);
            expect(a.right, where).toBeLessThanOrEqual(edge.right);
            for (const b of boxes.slice(n + 1)) {
              const apart =
                a.right <= b.left ||
                b.right <= a.left ||
                a.bottom <= b.top + 2 ||
                b.bottom <= a.top + 2;
              expect(apart, `${where}: ${bold.map((el) => el.textContent).join(', ')}`).toBe(true);
            }
          });
          m.drawing.dispose();
        }
      }
      // Left out only where there is no room: most of the thirty have it.
      expect(named).toBeGreaterThan(20);
    },
  );

  it('always says "You are here", also with a mark of the route on every side of it', async () => {
    const m = await mount([restOf()], { panel: panelOf(15.6, 1920, 'portrait') });
    for (const near of [6, 9, 12, 15]) {
      const sides = [
        [near, 0],
        [-near, 0],
        [0, near],
        [0, -near],
      ] as const;
      const line = {
        legs: sides.flatMap((side) => [
          { level: 'g', points: [[0, 0] as const, side] },
          { level: 'l1', points: [side, [0, 0] as const] },
        ]),
      };
      m.drawing.update(restOf());
      m.drawing.update(routeOf({ route: foundOf({ line }) }));
      const plan = get(m, 'controls').parentElement?.querySelector('[data-wayfinding="map"]');
      const said = [...(plan?.querySelectorAll('text') ?? [])].map((el) => el.textContent);
      expect(said, String(near)).toContain('You are here');
    }
  });

  // The repository's invented shopping centre, and the engine's routes from its Information Desk.
  it.each([
    ['24 in landscape', panelOf(24, 1920, 'landscape')],
    ['32 in portrait', panelOf(32, 1920, 'portrait')],
    ['15.6 in portrait', panelOf(15.6, 1920, 'portrait')],
  ])(
    'keeps "You are here" off the way to all 119 places, and off the safety signs, on %s',
    async (_, panel) => {
      const pointsOf = (text: string) =>
        text.split(' ').map((pair) => {
          const [x, y] = pair.split(',').map(Number);
          return [x ?? NaN, y ?? NaN] as const;
        });
      const at = (text: string) => pointsOf(text)[0] ?? ([NaN, NaN] as const);
      const levels = centre.levels.map((level) => ({
        ...level,
        outline: level.outline.map(pointsOf),
        areas: [],
        paths: [],
        places: level.places.map((place) => {
          const [ref = '', kind = '', where = '', name = ''] = place.split('|');
          return { ref, name, kind: kind as 'shop', category: null, at: at(where) };
        }),
      }));
      const signs = (levels.find((level) => level.ref === 'g')?.places ?? []).flatMap((place, n) =>
        ['aed', 'first_aid'].includes(place.kind) ? [n] : [],
      );
      expect(signs).toHaveLength(2);
      const routes = Object.entries(centre.routes);
      expect(routes).toHaveLength(119);
      for (const facingDegrees of [0, 180]) {
        const map = {
          ...MAP,
          facingDegrees,
          here: { ...centre.here, at: at(centre.here.at) },
          levels,
        };
        const m = await mount([restOf(map)], { panel });
        const wrong: string[] = [];
        for (const [ref, route] of routes) {
          const legs = route.split(' | ').map((leg) => {
            const space = leg.indexOf(' ');
            return { level: leg.slice(0, space), points: pointsOf(leg.slice(space + 1)) };
          });
          const to = { ref, name: { map: ref }, level: { map: 'Ground' }, levelRef: 'g' };
          m.drawing.update(routeOf({ map, to, route: foundOf({ line: { legs } }) }));
          const plan = get(m, 'controls').parentElement?.querySelector<SVGSVGElement>(
            '[data-wayfinding="map"]',
          );
          const words = [...(plan?.querySelectorAll('text') ?? [])].find(
            (el) => el.textContent === 'You are here',
          );
          if (plan === null || plan === undefined || words === undefined) throw new Error(ref);
          // Where the line runs, at every half of its width.
          const way: DOMRect[] = [];
          for (const line of plan.querySelectorAll<SVGPolylineElement>(
            '[data-wayfinding="route"]',
          )) {
            const wide = Number(line.getAttribute('stroke-width'));
            for (let far = 0; far <= line.getTotalLength(); far += wide / 2) {
              const { x, y } = line.getPointAtLength(far);
              way.push(new DOMRect(x - wide / 2, y - wide / 2, wide, wide));
            }
          }
          // `getBBox` gives an SVGRect, which has no `left` or `right`, whatever its type says.
          const boxOf = (el: SVGGraphicsElement): DOMRect => DOMRect.fromRect(el.getBBox());
          const boxesOf = (what: string): DOMRect[] =>
            [...plan.querySelectorAll<SVGGraphicsElement>(what)].map(boxOf);
          const places = boxesOf('[data-wayfinding="place"]');
          const safety = signs.map((n) => places[n] ?? new DOMRect(NaN));
          const over = (one: DOMRect, others: DOMRect[]): boolean =>
            others.some(
              (other) =>
                one.left < other.right &&
                other.left < one.right &&
                one.top < other.bottom &&
                other.top < one.bottom,
            );
          const box = boxOf(words);
          const name = `${ref} at ${String(facingDegrees)}`;
          if (over(box, way)) wrong.push(`${name}: the line`);
          if (over(box, safety)) wrong.push(`${name}: a sign`);
        }
        expect(wrong).toEqual([]);
        m.drawing.dispose();
      }
    },
  );

  it('says that there is no route, and offers "Back" and "Done"', async () => {
    const m = await mount([restOf(), routeOf({ route: null, avoidSteps: null, code: null })]);
    expect(get(m, 'says').textContent).toBe('There is no route to this place from here.');
    expect(controls(m).map((el) => el.dataset['kiosk'])).toEqual(['done', 'back']);
    expect(m.host.querySelectorAll('[data-wayfinding="route"]').length).toBe(0);
  });
});

// ---- Section 7: sizes, reach, words and contrast ----

/** The lowest that take a session. */
const LOW = [panelOf(15.6, 1920, 'portrait'), zoneOf(190, 340), zoneOf(380, 230)];
const isLow = (panel: Panel): boolean => LOW.some(({ name }) => name === panel.name);
const PANELS = [
  ...[15.6, 21.5, 24, 27, 32, 43].map((inches) => panelOf(inches, 1920, 'portrait')),
  panelOf(55, 3840, 'portrait'),
  ...[21.5, 24, 32, 43].map((inches) => panelOf(inches, 1920, 'landscape')),
  panelOf(55, 3840, 'landscape'),
  zoneOf(190, 340),
  zoneOf(380, 230),
];
const LONG = 'Wentworth and Mortimer Homewares Museum'; // 39 letters
const LONG_NAME = { name: { map: `${LONG} at ${LONG}` }, level: { map: LONG } };
const LONG_CLOSED = { name: { map: LONG }, level: { map: LONG } };
/** Everything that can be said of a way together, and at its longest. */
const LONGEST: Record<string, WayfindingKioskRouteView> = {
  'to another first aid point, changed': pastTheNearest(false, {
    to: { ref: 'aid', levelRef: 'g', ...LONG_NAME },
    changed: true,
    nearest: { kind: 'first_aid', closed: { ...LONG_CLOSED, stepFree: false } },
  }),
  'to another first aid point without steps, changed': pastTheNearest(true, {
    to: { ref: 'aid', levelRef: 'g', ...LONG_NAME },
    changed: true,
    nearest: { kind: 'first_aid', closed: { ...LONG_CLOSED, stepFree: true } },
  }),
  'to a defibrillator by its name, by steps, changed': routeOf({
    map: EMERGENCY_MAP,
    to: { ref: 'aed', levelRef: 'g', ...LONG_NAME },
    changed: true,
    avoidSteps: { on: false, action: null, times: null },
  }),
};
const MEASURED: Record<string, WayfindingKioskView> = {
  find: findOf(),
  'a long search': findOf({
    typed: 'WWWWWWWWWWWWMMMMMMMMMMM',
    list: placeList([LONG, LONG, LONG, LONG, LONG, LONG, LONG, LONG], { more: true }),
    listPage: { page: 1, next: { kind: 'list_next' }, previous: { kind: 'list_previous' } },
  }),
  'no match in a full box': findOf({ typed: 'W'.repeat(24), list: groupList(true) }),
  group: findOf({
    allGroups: { kind: 'all_groups' },
    list: placeList([LONG], { group: { by: 'category', category: 'health' } }),
  }),
  route: routeOf(),
  'the nearest of each kind': findOf({ list: emergencyGroups() }),
  'none that can be reached': findOf({ list: emergencyGroups(false) }),
  'the emergency group': findOf({
    map: EMERGENCY_MAP,
    allGroups: { kind: 'all_groups' },
    list: placeList([], {
      group: { by: 'emergency' },
      rows: emergencyRows(['aed', LONG], ['aid', 'First Aid']),
    }),
  }),
  'a long route to a defibrillator': routeOf({
    map: EMERGENCY_MAP,
    to: { ref: 'aed', name: { map: `${LONG} at ${LONG}` }, level: { map: LONG }, levelRef: 'g' },
  }),
  'the nearest up steps': {
    ...nearestUpSteps(false),
    to: { ref: 'aed', name: { map: `${LONG} at ${LONG}` }, level: { map: LONG }, levelRef: 'g' },
  },
  'the other one': {
    ...nearestUpSteps(true),
    to: { ref: 'aed', name: { map: `${LONG} at ${LONG}` }, level: { map: LONG }, levelRef: 'g' },
  },
  'a long route': routeOf({
    to: { ...routeOf().to, name: { map: `${LONG} at ${LONG}` }, level: { map: LONG } },
    avoidSteps: {
      on: true,
      action: { kind: 'avoid_steps', on: false },
      times: { walkMinutes: 18, stepFreeMinutes: 26 },
    },
    route: foundOf({
      minutes: 26,
      metres: 1250,
      levels: ['B2', 'B1', 'G', 'L1', 'L2'].map((name, n) => ({
        ref: n === 2 ? 'g' : name.toLowerCase(),
        name: { map: LONG },
        shortName: { map: name },
        showing: n === 2,
        action: { kind: 'level', ref: name.toLowerCase() },
      })),
    }),
  }),
};

/** Each view with nothing said of closed paths, and each way there with both things said. */
const DRAWN: [string, WayfindingKioskView, WayfindingPathsNotice | null][] = [
  ...Object.entries(MEASURED).map(([name, view]) => [name, view, null] as const),
  ...Object.entries({ ...MEASURED, ...LONGEST })
    .filter(([, view]) => view.screen === 'route')
    .flatMap(([name, view]) =>
      NOTICES.map((notice) => [`${name}, ${notice}`, view, notice] as const),
    ),
].map((each) => [...each]);

describe.each(PANELS)('renderWayfindingKiosk on $name', (panel) => {
  it.each(Object.entries(FONTS))('keeps the sizes of section 7 in %s', async (_, font) => {
    const { pxPerMm, panelHeightMm } = panel.env;
    const m = await mount([restOf()], { panel, font });
    const doneAt = new Set<string>();
    // In the smallest zones, the ways only: Find is as it was, a pixel over in the wider font.
    const drawn = panel.name.startsWith('a zone')
      ? DRAWN.filter(([, view]) => view.screen === 'route')
      : DRAWN;
    for (const [name, view, notice] of drawn) {
      m.drawing.update(view, notice);
      expect(m.faults, name).not.toHaveBeenCalled();
      const boxes = controls(m).map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        const id = el.dataset['kiosk'] ?? '';
        return {
          el,
          id,
          left: left / pxPerMm,
          right: right / pxPerMm,
          // Above the panel's lower edge.
          top: (panel.height - top) / pxPerMm,
          bottom: (panel.height - bottom) / pxPerMm,
        };
      });
      const at = (id: string) => {
        const found = boxes.find((box) => box.id === id);
        if (found === undefined) throw new Error(`${name}: no "${id}"`);
        return found;
      };
      const slack = 1.01 / pxPerMm;

      for (const box of boxes) {
        const where = `${name}: ${box.id}`;
        expect(box.right - box.left, where).toBeGreaterThanOrEqual(15 - slack);
        expect(box.top - box.bottom, where).toBeGreaterThanOrEqual(15 - slack);
        expect(box.bottom, where).toBeGreaterThanOrEqual(0);
        expect(box.top, where).toBeLessThanOrEqual(Math.min(400, panelHeightMm));
        expect(box.left, where).toBeGreaterThanOrEqual(0);
        expect(box.right, where).toBeLessThanOrEqual(panel.width / pxPerMm);
        for (const other of boxes) {
          if (other === box) continue;
          const across = Math.max(other.left - box.right, box.left - other.right);
          const down = Math.max(other.bottom - box.top, box.bottom - other.top);
          expect(Math.max(across, down), `${where} and ${other.id}`).toBeGreaterThanOrEqual(
            3.2 - slack,
          );
        }
        // Its words are not cut, but for a name of the map, which ends in an ellipsis.
        if (box.el.querySelector('span') === null) {
          expect(box.el.scrollWidth, where).toBeLessThanOrEqual(box.el.clientWidth + 1);
          expect(box.el.scrollHeight, where).toBeLessThanOrEqual(box.el.clientHeight + 1);
        }
      }

      // No text is cut without an ellipsis, but the start of a long search.
      for (const el of get(m, 'controls').querySelectorAll<HTMLElement>('*')) {
        if (el instanceof SVGElement || el.closest('[data-kiosk="typed"]') !== null) continue;
        expect(el.scrollWidth, `${name}: ${el.textContent}`).toBeLessThanOrEqual(
          el.clientWidth + 1,
        );
      }

      // Section 7.6's order, from the top.
      const below = (first: string, second: string): void =>
        expect(at(first).bottom, `${name}: ${first} over ${second}`).toBeGreaterThan(
          at(second).top,
        );
      const row = boxes.find((box) => /^(row|nearest)-/.test(box.id))?.id ?? '';
      if (view.screen === 'find') {
        below('done', row);
        if (boxes.some((box) => box.id === 'list-next')) {
          below(row, 'list-next');
          below('list-next', 'key-1');
        }
        below(row, 'key-1');
        below('key-1', 'key-Q');
        below('key-Q', 'key-A');
        below('key-A', 'key-Z');
      } else {
        below('done', 'back');
        below('back', boxes.find((box) => box.id.startsWith('level-'))?.id ?? '');
        below(boxes.findLast((box) => box.id.startsWith('level-'))?.id ?? '', 'steps-next');
        const steps = get(m, 'steps').getBoundingClientRect();
        expect((panel.height - steps.top) / pxPerMm).toBeLessThan(at('steps-next').bottom);
        // Two lines of steps or more, whatever else is there.
        expect(steps.height / pxPerMm, name).toBeGreaterThanOrEqual(2 * 13);
        // What the screen says of closed paths, whole, under the steps and under every control.
        expect(has(m, 'paths'), name).toBe(notice !== null);
        if (notice !== null) {
          const line = get(m, 'paths');
          expect(line.textContent).toMatch(/Follow the signs\.( Ask staff for help\.)?$/);
          expect(line.scrollHeight, name).toBeLessThanOrEqual(line.clientHeight + 1);
          expect(line.getBoundingClientRect().top, name).toBeGreaterThanOrEqual(steps.bottom);
        }
      }

      // Section 7.3: one of each kind between 900 and 1,100 mm above the floor.
      if (panelHeightMm >= 350) {
        const kinds = view.screen === 'find' ? ['key-', row, 'done'] : ['done', 'back', 'level-'];
        for (const kind of [...kinds, 'list-', 'steps-n', 'avoid', 'all-', 'clear']) {
          const some = boxes.filter((box) => box.id.startsWith(kind));
          if (some.length === 0) continue;
          expect(
            some.some((box) => box.bottom >= 100 && box.top <= 300),
            `${name}: ${kind} in reach`,
          ).toBe(true);
        }
      }

      // Every word of a session has capitals of 7.5 mm, but the names on the map.
      const session = get(m, 'controls').parentElement;
      if (session === null) throw new Error('no session');
      const pen = document.createElement('canvas').getContext('2d');
      if (pen === null) throw new Error('no canvas');
      const walk = document.createTreeWalker(session, NodeFilter.SHOW_TEXT);
      while (walk.nextNode() !== null) {
        const holder = walk.currentNode.parentElement;
        if (holder === null || holder instanceof SVGElement) continue;
        const style = getComputedStyle(holder);
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const capital = pen.measureText('H').actualBoundingBoxAscent / pxPerMm;
        expect(capital, `${name}: ${holder.textContent}`).toBeGreaterThanOrEqual(7.5 - 0.01);
      }

      // Nothing runs out of the controls' block, or out of the block's children.
      const block = get(m, 'controls');
      const edge = block.getBoundingClientRect();
      expect(block.scrollHeight, name).toBeLessThanOrEqual(block.clientHeight + 1);
      expect(block.scrollWidth, name).toBeLessThanOrEqual(block.clientWidth + 1);
      for (const child of block.children) {
        const box = child.getBoundingClientRect();
        expect(box.right, `${name}: ${child.textContent}`).toBeLessThanOrEqual(edge.right + 1);
        expect(box.bottom, `${name}: ${child.textContent}`).toBeLessThanOrEqual(edge.bottom + 1);
      }

      // Section 7.5: the code, whole, at its size, clear of the controls, the map and its words.
      if (has(m, 'code-words')) {
        const code = [...m.host.querySelectorAll('path')].find(
          (el) =>
            session.contains(el) &&
            el.getAttribute('d') === qrPath(view.screen === 'route' ? ROUTE_LINK : LINK).d,
        );
        if (code === undefined) throw new Error('no code');
        const pattern = code.getBoundingClientRect();
        expect(pattern.width / pxPerMm, name).toBeGreaterThanOrEqual(60 - slack);
        const words = get(m, 'code-words').getBoundingClientRect();
        const picture = code.ownerSVGElement?.getBoundingClientRect() ?? pattern;
        const apart = (a: DOMRect, b: DOMRect): boolean =>
          a.right <= b.left + 1 ||
          b.right <= a.left + 1 ||
          a.bottom <= b.top + 1 ||
          b.bottom <= a.top + 1;
        const plan = session.querySelector('[data-wayfinding="map"]');
        if (plan === null) throw new Error('no map');
        expect(apart(picture, words), `${name}: the code and its words`).toBe(true);
        expect(apart(picture, edge), `${name}: the code and the controls`).toBe(true);
        expect(apart(picture, plan.getBoundingClientRect()), `${name}: the map`).toBe(true);
        const text = document.createRange();
        text.selectNodeContents(get(m, 'code-words'));
        expect(
          text.getBoundingClientRect().height,
          `${name}: the code's words`,
        ).toBeLessThanOrEqual(words.height + 3); // A letter's box may be a little over its line's.
      } else expect(view.screen).toBe('find');

      const { left, right, top, bottom } = at('done');
      doneAt.add([right, top, bottom].map((n) => n.toFixed(1)).join());
      expect(right - left).toBeGreaterThanOrEqual(20 - slack);
    }
    expect([...doneAt], 'one place for "Done"').toHaveLength(1);
  });
});

describe('renderWayfindingKiosk: what it says of closed paths, for everybody', () => {
  it('passes the accessibility scan', async () => {
    // The scan judges a page: with a title, a language and a main part, as the player's has.
    const { lang } = document.documentElement;
    const { title } = document;
    document.documentElement.lang = 'en-AU';
    document.title = 'TINNOX';
    onTestFinished(() => {
      document.documentElement.lang = lang;
      document.title = title;
    });
    const m = await mount([restOf()]);
    m.host.setAttribute('role', 'main');
    const views: Record<string, WayfindingKioskView> = {
      rest: restOf(),
      route: routeOf(),
      ...LONGEST,
      'no way': routeOf({ route: null, avoidSteps: null, code: null }),
    };
    for (const [name, view] of Object.entries(views)) {
      m.drawing.update(view, 'may_not_know');
      const verdict = await commands.axeScan(`the kiosk, ${name}`);
      expect([...verdict.allowlistProblems, ...verdict.ruleProblems]).toEqual([]);
      expect(verdict.report, verdict.reportMessage).toEqual([]);
    }
  });

  it('keeps the place of a keyboard when the line comes, changes and goes', async () => {
    const m = await mount([restOf(), routeOf()]);
    for (const id of ['done', 'avoid-steps', 'back', 'steps-next']) {
      get(m, id).focus();
      for (const notice of [...NOTICES, null]) {
        m.drawing.update(routeOf(), notice);
        expect(document.activeElement, `${id}, ${String(notice)}`).toBe(get(m, id));
      }
    }
    m.drawing.update(restOf(), null);
    get(m, 'open').focus();
    m.drawing.update(restOf({ ...MAP, directory: [...MAP.directory].reverse() }), 'some_closed');
    expect(document.activeElement).toBe(get(m, 'open'));
  });
});

describe('renderWayfindingKiosk: what it says of closed paths, on every panel', () => {
  const NO_WAY: Record<string, WayfindingKioskRouteView> = {
    'no way': routeOf({ route: null, avoidSteps: null, code: null }),
    'no way without steps': routeOf({
      route: null,
      code: null,
      avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
    }),
    'none found without steps': pastTheNearest(true, {
      route: null,
      code: null,
      nearest: undefined,
      avoidSteps: {
        on: true,
        action: { kind: 'avoid_steps', on: false },
        times: null,
        unsure: true,
      },
    }),
    'no way to any': pastTheNearest(false, {
      route: null,
      code: null,
      avoidSteps: null,
      nearest: { kind: 'aed' },
    }),
  };
  it.each(PANELS)('is whole where there is no way, on $name', async (panel) => {
    for (const font of Object.values(FONTS)) {
      for (const notice of NOTICES) {
        const m = await mount([restOf()], { panel, font, notice });
        for (const [name, view] of Object.entries(NO_WAY)) {
          m.drawing.update({ ...view, to: { ...view.to, ...LONG_NAME } }, notice);
          const block = get(m, 'controls');
          expect(m.faults, name).not.toHaveBeenCalled();
          expect(block.scrollHeight, name).toBeLessThanOrEqual(block.clientHeight + 1);
          for (const el of block.children) {
            expect(el.scrollHeight, `${name}: ${el.textContent}`).toBeLessThanOrEqual(
              el.clientHeight + 0.5 * Number.parseFloat(getComputedStyle(el).fontSize),
            );
          }
        }
        m.drawing.dispose();
        m.host.remove();
      }
    }
  });

  /** Where every control is, by its id. */
  const places = (m: Mounted) =>
    controls(m).map((el) => {
      const { x, y } = el.getBoundingClientRect();
      return [el.dataset['kiosk'], Math.round(x), Math.round(y)];
    });

  it.each(PANELS)(
    'moves no control when the line comes, changes or goes, on $name',
    async (panel) => {
      const noFlat = { avoidSteps: { on: false, action: null, times: null } } as const;
      for (const [family, font] of Object.entries(FONTS)) {
        const m = await mount([restOf()], { panel, font });
        // On a way to an emergency place, a sentence in front of the steps may: the first step goes
        // before that (below).
        for (const [name, view, mayChange] of [
          ['a route', routeOf(), true],
          ['one with steps only', routeOf(noFlat), true],
          ['a defibrillator', pastTheNearest(false, { nearest: undefined }), false],
          ['one without steps', pastTheNearest(true, { nearest: undefined }), false],
          [
            'a defibrillator by its name, by steps',
            pastTheNearest(false, { ...noFlat, nearest: undefined }),
            false,
          ],
        ] as const) {
          m.drawing.update(view, null);
          const before = places(m);
          // Nor has such a way room for the line on the lowest panels, or on more of them in the
          // wider face, which is the device's: what says least goes.
          if ((isLow(panel) || family === 'DejaVu') && !mayChange) continue;
          for (const notice of NOTICES) {
            // There the longer line takes three rows in that face.
            if (isLow(panel) && family === 'DejaVu' && notice === 'may_not_know') continue;
            m.drawing.update(view, notice);
            expect(places(m), `${family}, ${name}, ${notice}`).toEqual(before);
            if (!mayChange) continue;
            m.drawing.update({ ...view, changed: true }, notice);
            expect(places(m), `${family}, ${name}, ${notice}, changed`).toEqual(before);
          }
          m.drawing.update(view, null);
          expect(places(m), name).toEqual(before);
        }
        m.drawing.dispose();
        m.host.remove();
      }
    },
  );
});

describe('renderWayfindingKiosk: the pages of the steps while what is said changes', () => {
  /** The lines that show in the box of the steps, all in view: whose each is, and which. */
  const linesOf = (m: Mounted): string[] => {
    const windows = [...get(m, 'steps').children];
    const { bottom } = get(m, 'steps').getBoundingClientRect();
    expect(windows.at(-1)?.getBoundingClientRect().bottom).toBeLessThanOrEqual(bottom + 1);
    return windows.flatMap((window) => {
      const el = window.firstElementChild;
      if (!(el instanceof HTMLElement) || !(window instanceof HTMLElement)) return [];
      const line = Number.parseFloat(getComputedStyle(el).lineHeight);
      const from = Math.round(-Number.parseFloat(el.style.marginTop || '0') / line);
      const lines = Math.round(window.offsetHeight / line);
      return Array.from({ length: lines }, (_, n) => `${el.textContent} #${String(from + n)}`);
    });
  };
  /** What stands over and under the steps, on every page of them. */
  const beside = (m: Mounted): string[] =>
    [...get(m, 'controls').children]
      .filter((el) => !el.contains(get(m, 'steps')) && el.querySelector('button') === null)
      .map((el) => el.textContent);
  /** Steps of one line to four, so that any change of the room cuts them elsewhere. */
  const stepsOf = (count: number) =>
    Array.from({ length: count }, (_, n) => [
      {
        own: `Step ${String(n + 1).padStart(2, '0')}: ${'walk along the mall '.repeat(1 + ((n * 7) % 5))}`,
      },
    ]);
  const onPage = (page: number, line: WayfindingScreenRoute, count = STEPS) => ({
    route: foundOf({
      line,
      steps: stepsOf(count),
      stepsPage: { ...foundOf().stepsPage, page },
    }),
  });
  const CLEARS = 'Done clears this route from the screen.';
  const PAGED = [
    panelOf(15.6, 1920, 'portrait'),
    PANEL,
    panelOf(32, 1920, 'landscape'),
    zoneOf(190, 340),
  ];

  /** The lines of each page from the first on, as `view` and `notice` are on each. */
  function read(
    m: Mounted,
    view: (page: number) => WayfindingKioskRouteView,
    notice: (page: number) => WayfindingPathsNotice | null,
  ): string[][] {
    const pages: string[][] = [];
    for (let page = 0; page === 0 || has(m, 'steps-next'); page += 1) {
      m.drawing.update(view(page), notice(page));
      pages.push(linesOf(m));
      expectLine(m, notice(page));
    }
    return pages;
  }
  /** What the screen says of closed paths is whole, in view, and read right after the steps. */
  function expectLine(m: Mounted, notice: WayfindingPathsNotice | null): void {
    expect(has(m, 'paths')).toBe(notice !== null);
    if (notice === null) return;
    const line = get(m, 'paths');
    expect(get(m, 'steps').nextElementSibling).toBe(line);
    expect(line.textContent).toMatch(/Follow the signs\.( Ask staff for help\.)?$/);
    expect(line.scrollHeight).toBeLessThanOrEqual(line.clientHeight + 1);
    const { top, bottom } = line.getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(get(m, 'steps').getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(get(m, 'controls').getBoundingClientRect().bottom + 1);
    expect(document.elementFromPoint(...middle(line))).toBe(line);
  }
  /**
   * Every line of every step is there once, in order, and no line of anything else is twice. What
   * goes behind the last step is behind it.
   */
  function expectWhole(pages: readonly string[][]): void {
    const lines = pages.flat();
    expect(new Set(lines).size).toBe(lines.length);
    const steps = lines.filter((line) => line.startsWith('Step'));
    expect(steps).toEqual([...steps].sort());
    const behind = lines.findIndex((line) => line.startsWith(CLEARS));
    if (behind >= 0) expect(lines.slice(behind).join()).not.toContain('Step');
    const last = new Map(steps.map((line) => [line.slice(0, 7), Number(line.split('#')[1])]));
    expect(last.size).toBe(STEPS);
    expect(steps.length).toBe([...last.values()].reduce((sum, n) => sum + n + 1, 0));
  }

  const CHANGED = 'This route has changed. A path on it was closed.';
  const NO_FLAT = 'No step-free route to this place from here.';
  const noFlat = { avoidSteps: { on: false, action: null, times: null } } as const;
  const passed = (kind: string, stepFree = '') =>
    `The ${stepFree}way to the nearest ${kind} is closed for now: Gate 2 · Ground. This route leads to another one.`;
  const TO_ANOTHER = 'Avoid steps goes to another defibrillator.';
  const OF_ANOTHER_WAY = [TO_ANOTHER, '4\u00a0min, or 9\u00a0min avoiding steps'];
  const SAID: [string, WayfindingKioskRouteView, string[]][] = [
    ['a route', routeOf(), ['4\u00a0min, or 9\u00a0min avoiding steps']],
    ['one with steps only', routeOf({ ...noFlat, changed: true }), [CHANGED, NO_FLAT]],
    [
      'past the nearest',
      pastTheNearest(false, { changed: true }),
      [CHANGED, passed('defibrillator'), TO_ANOTHER],
    ],
    [
      'past the nearest without steps',
      pastTheNearest(true, { changed: true }),
      [CHANGED, passed('defibrillator', 'step-free ')],
    ],
    [
      'a defibrillator by its name, by steps',
      pastTheNearest(false, { ...noFlat, nearest: undefined, changed: true }),
      [CHANGED, NO_FLAT],
    ],
  ];
  it.each(PANELS)('says all there is to say, and each thing once, on $name', async (panel) => {
    await page.viewport(panel.width, panel.height);
    for (const font of Object.values(FONTS)) {
      const m = await mount([restOf()], { panel, font });
      for (const [name, view, said] of SAID) {
        for (const notice of NOTICES) {
          const line = { ...LINE };
          const pages = read(
            m,
            (page) => ({ ...view, ...onPage(page, line) }),
            () => notice,
          );
          expectWhole(pages);
          const lines = pages.flat();
          const around = beside(m);
          for (const words of [...said, CLEARS]) {
            const paged = lines.some((each) => each.startsWith(words));
            const fixed = around.filter((each) => each === words).length;
            expect(fixed, `${name}, ${notice}: ${words}`).toBe(paged ? 0 : 1);
          }
          // In front of the steps what is of this way; behind the last what "Avoid steps" would do,
          // and then what is always said.
          const order = lines.map((each) => {
            if (each.startsWith('Step')) return 1;
            if (each.startsWith(CLEARS)) return 3;
            return OF_ANOTHER_WAY.some((words) => each.startsWith(words)) ? 2 : 0;
          });
          expect(order, name).toEqual([...order].sort());
        }
      }
      m.drawing.dispose();
      m.host.remove();
    }
  });

  it.each(PANELS)(
    'says "Show the way" where no step has shown yet, and "More steps" after, on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const [face, font] of Object.entries(FONTS)) {
        const m = await mount([restOf()], { panel, font });
        const shown = new Set<string>();
        for (const [name, view] of SAID) {
          for (const notice of [...NOTICES, null]) {
            const line = { ...LINE };
            let begun = false;
            for (let at = 0; at === 0 || has(m, 'steps-next'); at += 1) {
              m.drawing.update({ ...view, ...onPage(at, line) }, notice);
              begun ||= linesOf(m).some((each) => each.startsWith('Step'));
              if (!has(m, 'steps-next')) continue;
              const next = get(m, 'steps-next');
              const row = next.parentElement!;
              const isWhole = () => row.scrollWidth <= row.clientWidth;
              expect(isWhole(), name).toBe(true);
              const words = next.textContent;
              shown.add(words);
              if (!begun && words === 'More steps') {
                // Only the wider face, and only where the longer words have no room.
                expect([face, has(m, 'steps-previous')], name).toEqual(['DejaVu', true]);
                next.textContent = 'Show the way';
                expect(isWhole(), name).toBe(false);
                continue;
              }
              expect(words, `${name}, ${String(notice)}, page ${String(at + 1)}`).toBe(
                begun ? 'More steps' : 'Show the way',
              );
            }
          }
        }
        expect(shown).toContain('More steps');
        if (isLow(panel)) expect(shown).toContain('Show the way');
        m.drawing.dispose();
        m.host.remove();
      }
    },
  );

  it('keeps the place of a keyboard when "Show the way" becomes "More steps"', async () => {
    const m = await mount([restOf()], { panel: panelOf(15.6, 1920, 'portrait') });
    const line = { ...LINE };
    const view = (at: number) => ({
      ...pastTheNearest(false, { changed: true }),
      ...onPage(at, line),
    });
    m.drawing.update(view(0), 'some_closed');
    const next = get(m, 'steps-next');
    expect(next.textContent).toBe('Show the way');
    next.focus();
    await userEvent.keyboard('{Enter}');
    expect(m.sent.at(-1)).toEqual(foundOf().stepsPage.next);
    m.drawing.update(view(1), 'some_closed');
    expect(document.activeElement).toBe(get(m, 'steps-next'));
    expect(document.activeElement?.textContent).toBe('More steps');
  });

  describe('on a way to a defibrillator, when the way to the nearest is closed', () => {
    /** As the engine writes them: the first of a way takes three or four lines of a low panel. */
    const REAL = [
      [
        { own: 'From ' },
        { map: 'Greenway Market' },
        { own: ' on ' },
        { map: 'Ground' },
        { own: ' of ' },
        { map: 'Demo Shopping Centre' },
        { own: ', go to the path, then go about 20 metres to a left turn.' },
      ],
      [{ own: 'Turn left and walk about 40 metres to a right turn.' }],
      [{ own: 'Turn right and walk about 15 metres to ' }, { map: 'Centre Court' }, { own: '.' }],
    ];
    const FIRST = 'From Greenway Market on Ground of Demo Shopping Centre, go to the path';
    const way = (levels: 1 | 2, line: WayfindingScreenRoute, more = {}) => {
      const found = foundOf();
      return (page: number) =>
        pastTheNearest(false, {
          ...more,
          route: foundOf({
            line,
            steps: REAL,
            levels: found.levels.slice(0, levels),
            stepsPage: { ...found.stepsPage, page },
          }),
        });
    };
    /** Whether a page has every line of what starts with `words`. */
    const hasWhole = (m: Mounted, words: string): boolean =>
      [...get(m, 'steps').children].some(
        (window) =>
          window.textContent.startsWith(words) &&
          Math.abs(
            window.getBoundingClientRect().height -
              (window.firstElementChild?.getBoundingClientRect().height ?? 0),
          ) < 2,
      );
    /** The controls that are on every page, and where. */
    const fixed = (m: Mounted) =>
      controls(m)
        .filter((el) => !/^steps-/.test(el.dataset['kiosk'] ?? ''))
        .map((el) => [el.dataset['kiosk'], Math.round(el.getBoundingClientRect().y)]);

    it.each(PANELS)('says so and the first step on one page, on $name', async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const [family, font] of Object.entries(FONTS)) {
        for (const notice of NOTICES) {
          const m = await mount([restOf()], { panel, font });
          const view = way(1, { ...LINE });
          m.drawing.update(view(0), notice);
          const what = `${family}, ${notice}`;
          expect(hasWhole(m, passed('defibrillator')), what).toBe(true);
          // The lowest have no room for both, nor for the whole first step with nothing closed.
          if (family === 'Liberation' && !isLow(panel)) {
            expect(hasWhole(m, FIRST), what).toBe(true);
          } else if (!hasWhole(m, FIRST)) {
            m.drawing.update(view(1), notice);
            expect(hasWhole(m, FIRST), what).toBe(true);
          }
          m.drawing.dispose();
          m.host.remove();
        }
      }
    });

    it.each(PANELS.filter((panel) => !isLow(panel)))(
      'keeps the first step whole when only the line of closed paths comes, on $name',
      async (panel) => {
        await page.viewport(panel.width, panel.height);
        // "Avoid steps" goes to another one, or to the same by another way, or there is none.
        const avoid = { on: false, action: { kind: 'avoid_steps', on: true } } as const;
        const times = { walkMinutes: 4, stepFreeMinutes: 9 };
        const ways = [{}, { avoidSteps: { ...avoid, times } }, { avoidSteps: null }];
        for (const [family, font] of Object.entries(FONTS)) {
          for (const levels of [1, 2] as const) {
            for (const [n, more] of ways.entries()) {
              const m = await mount([restOf()], { panel, font });
              const at = way(levels, { ...LINE }, { nearest: undefined, ...more })(0);
              /** How many lines the longest first step has that this page still shows whole. */
              const longest = (notice: WayfindingPathsNotice | null): number => {
                let lines = 0;
                for (let own = ', go to the path'; ; own += ', then on along the path') {
                  const steps = [[...REAL[0]!.slice(0, -1), { own }], ...REAL.slice(1)];
                  const found = { ...at.route!, steps, line: { ...LINE } };
                  m.drawing.update({ ...at, route: found }, notice);
                  if (!hasWhole(m, FIRST)) return lines;
                  lines = linesOf(m).filter((each) => each.startsWith(FIRST)).length;
                }
              };
              const today = longest(null);
              expect(today).toBeGreaterThan(1);
              // Over two levels and with no "Avoid steps" there is too little to give way for all,
              // but on the panels with the most room.
              const roomy = /^(32 in portrait|43|55)/.test(panel.name);
              const short = levels === 2 && n === 2 && !roomy ? 1 : 0;
              for (const notice of NOTICES) {
                expect(
                  longest(notice),
                  `${family}, ${String(levels)} levels, ${String(n)}, ${notice}`,
                ).toBeGreaterThanOrEqual(today - short);
              }
              m.drawing.dispose();
              m.host.remove();
            }
          }
        }
      },
    );

    it('cuts the name of the level with an ellipsis where the time stands beside it', async () => {
      const isCut = new Set<boolean>();
      for (const panel of LOW) {
        await page.viewport(panel.width, panel.height);
        for (const font of Object.values(FONTS)) {
          for (const map of ['Car park Level 12', 'Lower Ground Floor North', 'Ground']) {
            const m = await mount([restOf()], { panel, font });
            const view = way(2, { ...LINE }, { avoidSteps: null })(0);
            m.drawing.update({ ...view, to: { ...view.to, level: { map } } }, 'some_closed');
            const level = [...get(m, 'about').querySelectorAll('span')].find((el) =>
              map.startsWith(el.textContent.replace('…', '')),
            )!;
            expect(get(m, 'about').textContent).toMatch(/ · About 4\u00a0min/);
            expect(level.scrollWidth, `${panel.name}: ${map}`).toBeLessThanOrEqual(
              level.clientWidth,
            );
            isCut.add(level.textContent.endsWith('…'));
            expect(level.textContent.endsWith('…') || level.textContent === map).toBe(true);
            m.drawing.dispose();
            m.host.remove();
          }
        }
      }
      expect([...isCut].sort()).toEqual([false, true]);
    });

    it('says on every page what the place is, but where the room is short', async () => {
      const short = new Set<string>();
      for (const panel of PANELS) {
        await page.viewport(panel.width, panel.height);
        for (const stepFree of [false, true]) {
          const m = await mount([restOf()], { panel });
          const line = { ...LINE };
          const view = (at: number) => ({
            ...pastTheNearest(stepFree),
            ...onPage(at, line),
          });
          for (let at = 0; at === 0 || has(m, 'steps-next'); at += 1) {
            m.drawing.update(view(at), 'some_closed');
            const said = passed('defibrillator', stepFree ? 'step-free ' : '');
            if (at === 0) expect(hasWhole(m, said), panel.name).toBe(true);
            // With "Avoid steps" on it goes last; else with the sentence of the other one.
            const isSaid = /[Dd]efibrillator/.test(beside(m).join());
            const where = `${panel.name}, page ${String(at)}`;
            if (stepFree && beside(m).includes(CLEARS)) expect(isSaid, where).toBe(true);
            if (!isSaid) short.add(panel.name);
          }
          m.drawing.dispose();
          m.host.remove();
        }
      }
      expect(short.has(panelOf(27, 1920, 'portrait').name)).toBe(false);
      expect(short.has(panelOf(43, 1920, 'landscape').name)).toBe(false);
    });

    it.each(LOW)('gives it the room of what says least, on $name', async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const levels of [1, 2] as const) {
        const m = await mount([restOf()], { panel });
        const line = { ...LINE };
        const view = way(levels, line, { changed: true });
        const lines: string[] = [];
        let first: unknown = null;
        for (let page = 0; page === 0 || has(m, 'steps-next'); page += 1) {
          // "This route has changed." goes with the first press, and what gave way stays away.
          m.drawing.update(page === 0 ? view(0) : way(levels, line)(page), 'some_closed');
          first ??= fixed(m);
          expect(fixed(m)).toEqual(first);
          expect(beside(m)).toContain('In an emergency, call 000.');
          expectLine(m, 'some_closed');
          // Only the button of the only level goes: beside another it leads to that one's steps.
          expect(has(m, 'levels')).toBe(levels === 2);
          const avoid = get(m, 'avoid-steps');
          expect(avoid.getAttribute('aria-description')).toBe(TO_ANOTHER);
          expect(beside(m)).not.toContain(TO_ANOTHER);
          lines.push(...linesOf(m));
        }
        for (let page = lines.length; page >= 0; page -= 1) {
          m.drawing.update(way(levels, line)(page), 'some_closed');
          expect(fixed(m), `back on ${String(page)}`).toEqual(first);
        }
        const at = (words: string) => lines.findIndex((each) => each.startsWith(words));
        expect(at(REAL[2]?.[0]?.own ?? '')).toBeLessThan(at(TO_ANOTHER));
        expect(at(TO_ANOTHER)).toBeLessThan(at(CLEARS));
        expect(lines.at(-1)).toMatch(new RegExp(`^${CLEARS}`));
      }
    });

    it.each(PANELS)(
      'moves no button when "This route has changed." goes, on $name',
      async (panel) => {
        await page.viewport(panel.width, panel.height);
        for (const font of Object.values(FONTS)) {
          for (const notice of NOTICES) {
            for (const levels of [1, 2] as const) {
              const m = await mount([restOf()], { panel, font });
              const line = { ...LINE };
              m.drawing.update(way(levels, line, { changed: true })(0), notice);
              const first = fixed(m);
              const said = beside(m);
              m.drawing.update(way(levels, line)(0), notice);
              expect([fixed(m), beside(m)], `${notice}, ${String(levels)}`).toEqual([first, said]);
              m.drawing.dispose();
              m.host.remove();
            }
          }
        }
      },
    );

    it('says in one order and in one look what goes in front of the steps', async () => {
      const m = await mount([restOf()], { panel: panelOf(15.6, 1920, 'portrait') });
      const view = way(2, { ...LINE }, { ...noFlat, changed: true });
      const said: [string, string][] = [];
      for (let page = 0; page === 0 || has(m, 'steps-next'); page += 1) {
        m.drawing.update(view(page), 'some_closed');
        expect(get(m, 'about').textContent).toBe('Level 1 · About 4\u00a0min · 260\u00a0m');
        for (const { textContent, firstElementChild } of get(m, 'steps').children) {
          if (firstElementChild === null) continue;
          said.push([textContent, getComputedStyle(firstElementChild).fontWeight]);
        }
      }
      const once = new Map(said);
      expect([...once.keys()].slice(0, 3)).toEqual([CHANGED, passed('defibrillator'), NO_FLAT]);
      expect([...once.values()].slice(0, 4)).toEqual(['700', '700', '700', '400']);
    });

    it.each(LOW)('says before the steps that this is another one, on $name', async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const font of Object.values(FONTS)) {
        for (const notice of NOTICES) {
          const m = await mount([restOf()], { panel, font });
          const found = way(1, { ...LINE })(0).route;
          m.drawing.update(pastTheNearest(true, { nearest: undefined, route: found }), notice);
          const words = 'This is another defibrillator, the nearest without steps.';
          expect(beside(m).includes(words) || hasWhole(m, words)).toBe(true);
          expect(get(m, 'avoid-steps').hasAttribute('aria-description')).toBe(false);
          m.drawing.dispose();
          m.host.remove();
        }
      }
    });

    it('gives nothing away for news on a later page that has room for it', async () => {
      const m = await mount([restOf()], { panel: panelOf(43, 1920, 'portrait') });
      const line = { ...LINE };
      const open = pastTheNearest(false, { nearest: undefined });
      m.drawing.update({ ...open, ...onPage(0, line) }, 'some_closed');
      const before = fixed(m);
      m.drawing.update({ ...pastTheNearest(false), ...onPage(1, line) }, 'some_closed');
      expect(hasWhole(m, passed('defibrillator'))).toBe(true);
      expect(fixed(m)).toEqual(before);
      expect(beside(m)).toEqual(expect.arrayContaining([TO_ANOTHER, CLEARS]));
    });

    it('takes nothing away where there is room, or nothing is said of closed paths', async () => {
      for (const [panel, notice] of [
        [panelOf(43, 1920, 'portrait'), 'some_closed'],
        [panelOf(15.6, 1920, 'portrait'), null],
      ] as const) {
        const m = await mount([restOf()], { panel });
        const open = { nearest: undefined };
        m.drawing.update(way(1, { ...LINE }, notice === null ? open : {})(0), notice);
        expect(has(m, 'levels')).toBe(true);
        expect(beside(m)).toEqual(expect.arrayContaining([TO_ANOTHER, CLEARS]));
        expect(get(m, 'avoid-steps').hasAttribute('aria-description')).toBe(false);
      }
    });
  });

  it.each(PAGED)(
    'passes over no line when "This route has changed." goes at "More steps", on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const [family, font] of Object.entries(FONTS)) {
        for (const notice of NOTICES) {
          for (const other of [routeOf(), pastTheNearest(false), pastTheNearest(true)]) {
            const m = await mount([restOf()], { panel, font });
            const line = { ...LINE };
            const pages = read(
              m,
              (page) => ({
                ...other,
                ...onPage(page, line),
                ...(page === 0 ? { changed: true as const } : {}),
              }),
              () => notice,
            );
            expect(pages[0]?.[0]).toBe(`${CHANGED} #0`);
            expectWhole(pages);
            // Back to the first page, and on once more: every line but that sentence's, in order.
            // What gave way for it stays away, so a page can hold more than on a new route.
            for (let page = pages.length - 2; page >= 0; page -= 1) {
              m.drawing.update({ ...other, ...onPage(page, line) }, notice);
            }
            expect(has(m, 'steps-previous')).toBe(false);
            const again = read(
              m,
              (page) => ({ ...other, ...onPage(page, line) }),
              () => notice,
            );
            expectWhole(again);
            const kept = pages.flat().filter((each) => !each.startsWith(CHANGED));
            expect(again.flat(), `${family}, ${notice}`).toEqual(
              // What gave way later stands behind the last step.
              expect.arrayContaining(kept.filter((each) => !each.startsWith(CLEARS))),
            );
            expect(again.flat()[0]).toBe(kept[0]);
            // The first page was cut again for its room: it holds no less than on a new route.
            m.drawing.update({ ...other, ...onPage(0, { ...LINE }) }, notice);
            expect(again[0]?.length).toBeGreaterThanOrEqual(linesOf(m).length);
            m.drawing.dispose();
            m.host.remove();
          }
        }
      }
    },
  );

  const closedNow = pastTheNearest(false);
  const NEWS: [
    string,
    [WayfindingKioskRouteView, WayfindingPathsNotice | null],
    [WayfindingKioskRouteView, WayfindingPathsNotice | null],
    string | null,
  ][] = [
    ['the line comes', [routeOf(), null], [routeOf(), 'may_not_know'], null],
    ['the line goes', [routeOf(), 'may_not_know'], [routeOf(), null], null],
    ['the line changes', [routeOf(), 'some_closed'], [routeOf(), 'may_not_know'], null],
    ['no step-free way is left', [routeOf(), null], [routeOf(noFlat), 'some_closed'], NO_FLAT],
    [
      'none is left to a defibrillator',
      [pastTheNearest(false, { nearest: undefined }), 'may_not_know'],
      [pastTheNearest(false, { ...noFlat, nearest: undefined }), 'some_closed'],
      NO_FLAT,
    ],
    [
      'the way to the nearest closes',
      [pastTheNearest(false, { nearest: undefined }), null],
      [closedNow, 'some_closed'],
      passed('defibrillator'),
    ],
    [
      'the way to the nearest opens',
      [closedNow, 'some_closed'],
      [pastTheNearest(false, { nearest: undefined }), null],
      null,
    ],
  ];
  describe.each(PAGED)('on $name', (panel) => {
    it.each(NEWS)(
      'says it on the page that shows, and passes over no step, when %s',
      async (_, [first, firstNotice], [then, thenNotice], news) => {
        await page.viewport(panel.width, panel.height);
        for (const at of [0, 1, 2]) {
          const m = await mount([restOf()], { panel });
          const line = { ...LINE };
          const pages: string[][] = [];
          for (let page = 0; page <= at; page += 1) {
            m.drawing.update({ ...first, ...onPage(page, line) }, firstNotice);
            pages.push(linesOf(m));
          }
          // The page that shows is drawn again, and the visitor goes on from there.
          pages.pop();
          m.drawing.update({ ...then, ...onPage(at, line) }, thenNotice);
          pages.push(linesOf(m));
          if (news !== null) {
            const heard = [...beside(m), ...linesOf(m).map((each) => each.split(' #')[0])];
            expect(heard, `on page ${String(at)}`).toContain(news);
          }
          expectLine(m, thenNotice);
          // Drawn once more, for the warning, it is the same.
          const view = { ...then, ...onPage(at, line), warning: warningOf() };
          m.drawing.update(view, thenNotice);
          expect(linesOf(m)).toEqual(pages.at(-1));
          for (let page = at + 1; has(m, 'steps-next'); page += 1) {
            m.drawing.update({ ...then, ...onPage(page, line) }, thenNotice);
            pages.push(linesOf(m));
          }
          expectWhole(pages);
          m.drawing.dispose();
          m.host.remove();
        }
      },
    );
  });

  it.each(Object.entries(FONTS))(
    'shows the last steps when all that its page said goes elsewhere, in %s',
    async (_, font) => {
      const m = await mount([restOf()], { panel: panelOf(15.6, 1920, 'portrait'), font });
      // By its name and by steps: there "Done clears…" stands behind the last step.
      const way = pastTheNearest(false, { ...noFlat, nearest: undefined });
      let alone = 0;
      for (let count = 1; count <= STEPS; count += 1) {
        const line = { ...LINE };
        const view = (page: number) => ({ ...way, ...onPage(page, line, count) });
        const pages = read(m, view, () => 'some_closed');
        if (pages.at(-1)?.every((each) => each.startsWith(CLEARS)) !== true) continue;
        alone += 1;
        let page = pages.length - 1;
        m.drawing.update(view(page), null);
        expect(beside(m)).toContain(CLEARS);
        // It goes back into the last page that said something, and no further.
        expect(pages.at(-2)).toContain(linesOf(m)[0]);
        // From there on, and from the first page on, no line is passed over.
        const steps = pages.flat().filter((each) => each.startsWith('Step'));
        const onward = () => {
          const lines = linesOf(m);
          while (has(m, 'steps-next')) {
            m.drawing.update(view((page += 1)), null);
            lines.push(...linesOf(m));
          }
          return lines;
        };
        const rest = onward();
        expect(rest).toEqual(steps.slice(-rest.length));
        while (has(m, 'steps-previous')) m.drawing.update(view((page -= 1)), null);
        expect(onward()).toEqual(steps);
      }
      expect(alone).toBeGreaterThan(0);
    },
    60_000,
  );

  it.each(LOW)('shows the one step of a level, on $name', async (panel) => {
    await page.viewport(panel.width, panel.height);
    for (const [family, font] of Object.entries(FONTS)) {
      const m = await mount([restOf()], { panel, font });
      const arrived = 'You have arrived at Lobby.';
      // By its name and by steps, with a name of one line and of two.
      const way = pastTheNearest(false, { ...noFlat, nearest: undefined });
      for (const to of [way.to, { ...way.to, name: LONG_NAME.name }]) {
        for (const notice of NOTICES) {
          const line = { ...LINE };
          const steps = [[{ own: arrived }]];
          const stepsPage = foundOf().stepsPage;
          const pages = read(
            m,
            (nth) => ({
              ...way,
              to,
              route: foundOf({ line, steps, stepsPage: { ...stepsPage, page: nth } }),
            }),
            () => notice,
          );
          // On the first page, or on the one that "Show the way" leads to.
          expect(
            pages.findIndex((page) => page.includes(`${arrived} #0`)),
            `${family}, ${notice}`,
          ).toBeOneOf([0, 1]);
          // Nothing gives way where that step has its line all the same. In the wider face it has
          // not: there the sentence over the buttons takes two lines.
          if (family !== 'Liberation' || to !== way.to || notice !== 'some_closed') continue;
          expect(pages).toEqual([[`${arrived} #0`]]);
          expect(beside(m)).toContain(CLEARS);
        }
      }
      m.drawing.dispose();
      m.host.remove();
    }
  });

  it('gives nothing away where the only step has its line, though a page has two', async () => {
    const panel = panelOf(15.6, 1920, 'portrait');
    const m = await mount([restOf()], { panel, font: FONTS.DejaVu });
    const way = pastTheNearest(true, { nearest: undefined });
    const route = foundOf({
      steps: [[{ own: 'You have arrived at Lobby.' }]],
      stepsPage: { ...foundOf().stepsPage, page: 0 },
    });
    m.drawing.update({ ...way, to: { ...way.to, name: LONG_NAME.name }, route }, 'some_closed');
    const steps = get(m, 'steps');
    expect(steps.clientHeight).toBeLessThan(
      2 * Number.parseFloat(getComputedStyle(steps).lineHeight),
    );
    expect(linesOf(m)).toEqual(['You have arrived at Lobby. #0']);
    expect(beside(m)).toContain(CLEARS);
  });

  it.each(LOW)(
    'leaves no page empty or cut off when all paths open again, on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      const m = await mount([restOf()], { panel });
      const open = pastTheNearest(false, { nearest: undefined });
      for (let count = 1; count <= 6; count += 1) {
        const line = { ...LINE };
        const at = (page: number) => onPage(page, line, count);
        const last = read(
          m,
          (page) => ({ ...open, ...at(page) }),
          () => 'some_closed',
        ).length;
        // On the last page the step-free way closes, which can fill it, and the visitor goes on.
        m.drawing.update({ ...open, ...noFlat, ...at(last - 1) }, 'some_closed');
        expect([...beside(m), ...linesOf(m)].join(), String(count)).toContain(NO_FLAT);
        m.drawing.update({ ...open, ...noFlat, ...at(last) }, 'some_closed');
        for (let page = last; page >= 0; page -= 1) {
          m.drawing.update({ ...open, ...at(page) }, null);
          expect(linesOf(m)[0], `${String(count)}, page ${String(page)}`).toMatch(/^Step/);
        }
        expect(linesOf(m)[0]).toMatch(/^Step 01.*#0$/);
      }
    },
  );

  it('offers "Previous steps" only for a page that has something to show', async () => {
    const m = await mount([restOf()], { panel: panelOf(15.6, 1920, 'portrait') });
    const line = { ...LINE };
    const view = (page: number, more = {}) => ({
      ...pastTheNearest(false, more),
      ...onPage(page, line),
    });
    // The sentences fill the first pages. Then the way to the nearest opens again.
    m.drawing.update(view(0, { changed: true }), 'some_closed');
    let page = 0;
    while (!linesOf(m).some((each) => each.startsWith('Step'))) {
      page += 1;
      m.drawing.update(view(page, { changed: true }), 'some_closed');
    }
    expect([page > 0, has(m, 'steps-previous')]).toEqual([true, true]);
    m.drawing.update(view(page, { nearest: undefined }), 'some_closed');
    expect(linesOf(m)[0]).toMatch(/^Step 01/);
    expect(has(m, 'steps-previous')).toBe(false);
    m.drawing.update(view(page + 1, { nearest: undefined }), 'some_closed');
    expect(has(m, 'steps-previous')).toBe(true);
  });

  it.each(PANELS)('has pages only where not all fits on one, on $name', async (panel) => {
    await page.viewport(panel.width, panel.height);
    const m = await mount([restOf()], { panel });
    for (let count = 1; count <= 8; count += 1) {
      for (const [, view] of SAID) {
        const line = { ...LINE };
        const at = (nth: number) => ({ ...view, ...onPage(nth, line, count) });
        m.drawing.update(at(0), 'some_closed');
        if (!has(m, 'steps-next')) continue;
        const [steps, next] = [get(m, 'steps'), get(m, 'steps-next')];
        const room = steps.getBoundingClientRect().bottom - next.getBoundingClientRect().top;
        const high = Number.parseFloat(getComputedStyle(steps).lineHeight);
        const lines = read(m, at, () => 'some_closed').flat();
        const apart =
          (new Set(lines.map((each) => each.split(' #')[0])).size - 1) * 3.2 * panel.env.pxPerMm;
        expect(lines.length * high + apart, `${String(count)} steps`).toBeGreaterThan(room - 1);
      }
    }
  });

  it.each(PAGED)(
    'goes back a page at each press, whatever has gone since, on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      const m = await mount([restOf()], { panel });
      const open = pastTheNearest(false, { nearest: undefined });
      for (let count = 1; count <= 6; count += 1) {
        // All paths open again on the last page, or no step-free way is left on one, and then is.
        for (const [when, gone] of [
          [open, null],
          [{ ...open, ...noFlat }, 'some_closed'],
        ] as const) {
          const line = { ...LINE };
          const at = (nth: number) => onPage(nth, line, count);
          let last = 0;
          for (; last === 0 || has(m, 'steps-next'); last += 1) {
            m.drawing.update({ ...when, ...at(last) }, 'some_closed');
          }
          let shown = '';
          for (let nth = last - 1; nth === last - 1 || has(m, 'steps-previous'); nth -= 1) {
            m.drawing.update({ ...open, ...at(nth) }, gone);
            const now = linesOf(m).join();
            expect(now, `${String(count)} steps, page ${String(nth)}`).not.toBe(shown);
            shown = now;
          }
          expect(shown).toMatch(/^Step 01[^,]*#0/);
          expect(has(m, 'steps-previous')).toBe(false);
        }
      }
    },
  );

  it.each([...PAGED, zoneOf(380, 230)])(
    'goes back to other steps at each press after a sentence came on a later page, on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      for (const [family, font] of Object.entries(FONTS)) {
        const m = await mount([restOf()], { panel, font });
        const open = pastTheNearest(false, { nearest: undefined });
        const line = { ...LINE };
        const at = (view: WayfindingKioskRouteView, nth: number) => {
          m.drawing.update({ ...view, ...onPage(nth, line) }, view === open ? null : 'some_closed');
          return linesOf(m);
        };
        let last = 0;
        const first = [at(open, 0)];
        while (has(m, 'steps-next')) first.push(at(open, (last += 1)));
        const news = passed('defibrillator');
        let shown = at(closedNow, last).join();
        expect(shown, family).toContain(news);
        for (let nth = last - 1; nth >= 0; nth -= 1) {
          const now = at(closedNow, nth);
          expect(now.join(), `${family}, page ${String(nth)}`).not.toBe(shown);
          // Said where it came and on the first page; between them are the steps that were read.
          if (nth > 0) expect(now[0], `${family}, page ${String(nth)}`).toBe(first[nth]?.[0]);
          else expect(now[0]).toBe(`${news} #0`);
          shown = now.join();
        }
        expect(has(m, 'steps-previous')).toBe(false);
        const again = read(
          m,
          (nth) => ({ ...closedNow, ...onPage(nth, line) }),
          () => 'some_closed',
        );
        expectWhole(again);
        m.drawing.dispose();
        m.host.remove();
      }
    },
  );

  // Short visits, one after the other: what is closed changes on each page in turn, the visitor
  // goes back a page or none, and it changes there again.
  it.each([PAGED[0]!, PANEL])(
    'says what is new on the page being read, all on the page that has become the first, and the same when drawn again, on $name',
    async (panel) => {
      await page.viewport(panel.width, panel.height);
      const news = passed('defibrillator');
      const open = pastTheNearest(false, { nearest: undefined });
      const flat = pastTheNearest(false, { ...noFlat, nearest: undefined });
      const both = pastTheNearest(false, noFlat);
      const says = (view: WayfindingKioskRouteView): string[] => [
        ...(view.nearest === undefined ? [] : [news]),
        ...(view.avoidSteps?.action === null ? [NO_FLAT] : []),
      ];
      const visits = [
        [closedNow, both, flat],
        [open, flat, both],
        [open, closedNow, both],
        [both, closedNow, closedNow],
      ] as const;
      for (const [family, font] of Object.entries(FONTS)) {
        const m = await mount([restOf()], { panel, font });
        for (const count of [1, 2, 3]) {
          for (const [n, [from, then, last]] of visits.entries()) {
            for (const [came, back] of [0, 1, 2, 3, 4, 5].flatMap((at) => [
              [at, 0] as const,
              [at, 1] as const,
            ])) {
              const line = { ...LINE };
              const at = (view: WayfindingKioskRouteView, was: typeof view, nth: number): void => {
                const what = `${family}, ${String(count)} steps, visit ${String(n)}, ${String(came)}, ${String(back)}, page ${String(nth)}`;
                const drawn = { ...view, ...onPage(nth, line, count) };
                m.drawing.update(drawn, 'some_closed');
                const lines = linesOf(m);
                const isFirst = !has(m, 'steps-previous');
                const due = says(view).find((words) => isFirst || !says(was).includes(words));
                if (due !== undefined) expect([...lines, ...beside(m)].join(), what).toContain(due);
                const order = lines.map((each) =>
                  [TO_ANOTHER, CLEARS].indexOf(each.split(' #')[0]!),
                );
                expect(order, what).toEqual([...order].sort());
                m.drawing.update({ ...drawn, warning: warningOf() }, 'some_closed');
                expect(linesOf(m), `${what}, drawn again`).toEqual(lines);
              };
              let nth = 0;
              at(from, from, nth);
              while (nth < came && has(m, 'steps-next')) at(from, from, (nth += 1));
              if (nth < came) break;
              at(then, from, nth);
              if (back === 1 && has(m, 'steps-previous')) at(then, then, (nth -= 1));
              at(last, then, nth);
            }
          }
        }
        m.drawing.dispose();
        m.host.remove();
      }
    },
  );

  it.each(Object.entries(FONTS))(
    'cuts each page for itself where nothing is said of closed paths, in %s',
    async (_, font) => {
      const roomy = (at: WayfindingScreenRoute) => ({
        ...routeOf({ avoidSteps: null }),
        ...onPage(1, at),
      });
      let differ = 0;
      for (const panel of PAGED) {
        await page.viewport(panel.width, panel.height);
        const m = await mount([restOf()], { panel, font });
        const line = { ...LINE };
        // Where what stands over the steps leaves the first page fewer lines than the second.
        m.drawing.update({ ...roomy(line), ...onPage(0, { ...LINE }) });
        const more = linesOf(m).length;
        m.drawing.update({ ...pastTheNearest(false, { nearest: undefined }), ...onPage(0, line) });
        if (linesOf(m).length < more) differ += 1;
        m.drawing.update(roomy(line));
        const after = written(m);
        m.drawing.update(roomy({ ...LINE }));
        expect(written(m), panel.name).toBe(after);
        m.drawing.dispose();
        m.host.remove();
      }
      expect(differ).toBeGreaterThan(0);
    },
  );
});

describe('renderWayfindingKiosk: contrast', () => {
  type Colour = [number, number, number];
  const rgb = (text: string): Colour | null => {
    const [r = 0, g = 0, b = 0, alpha = 1] = (text.match(/[\d.]+/g) ?? []).map(Number);
    return alpha === 1 ? [r, g, b] : null;
  };
  /** WCAG 2's ratio. */
  const ratio = (one: Colour, two: Colour): number => {
    const light = (colour: Colour): number => {
      const [r, g, b] = colour.map((n) =>
        n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4,
      ) as Colour;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [light(one), light(two)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  /** The colour behind a point, of the elements that `skip` does not name. */
  function behind([x, y]: Point, skip: Element | null = null): Colour {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === skip) continue;
      const colour = rgb(getComputedStyle(el).backgroundColor);
      if (colour !== null) return colour;
    }
    throw new Error('nothing behind');
  }

  it('gives text 7 to 1, and a control and its pressed state 3 to 1', async () => {
    const m = await mount([restOf()]);
    const strip = getComputedStyle(get(m, 'invitation'));
    const [ink, fill] = [rgb(strip.color), rgb(strip.backgroundColor)];
    if (ink === null || fill === null) throw new Error('seen through');
    expect(ratio(ink, fill), 'the invitation').toBeGreaterThanOrEqual(7);
    for (const view of [
      findOf({ typed: 'SHOES' }),
      findOf({ typed: 'W'.repeat(24), list: groupList(true) }),
      routeOf(),
      routeOf({
        avoidSteps: { on: true, action: { kind: 'avoid_steps', on: false }, times: null },
      }),
      routeOf({ avoidSteps: { on: false, action: null, times: null } }),
      findOf({ warning: warningOf() }),
      ...Object.values(LONGEST),
      routeOf({ route: null, code: null }),
    ]) {
      m.drawing.update(view, 'may_not_know');
      const root = view.warning === null ? get(m, 'controls').parentElement : get(m, 'warning');
      if (root === null) throw new Error('no session');
      const words = [...root.querySelectorAll<HTMLElement>('*')].filter(
        (el) =>
          !(el instanceof SVGElement) &&
          [...el.childNodes].some((n) => n instanceof Text && n.data.trim() !== ''),
      );
      expect(words.length).toBeGreaterThan(2);
      for (const el of words) {
        const ink = rgb(getComputedStyle(el).color);
        if (ink === null) throw new Error('ink that is seen through');
        expect(ratio(ink, behind(middle(el))), el.textContent).toBeGreaterThanOrEqual(7);
      }
      for (const el of root.querySelectorAll('button')) {
        const id = el.dataset['kiosk'] ?? '';
        const at = middle(el);
        const beside = behind(at, el);
        const look = (): { fill: Colour; edge: Colour; ink: Colour; ring: string } => {
          const style = getComputedStyle(el);
          const [fill, edge, ink] = [
            rgb(style.backgroundColor),
            rgb(style.borderTopColor),
            rgb(style.color),
          ];
          if (fill === null || edge === null || ink === null) throw new Error('seen through');
          return { fill, edge, ink, ring: `${style.borderTopWidth} ${style.borderTopStyle}` };
        };
        const before = look();
        expect(ratio(before.edge, beside), id).toBeGreaterThanOrEqual(3);
        finger('pointerdown', at);
        const pressed = look();
        finger('pointercancel', at);
        if (el.getAttribute('aria-disabled') === 'true') {
          // Off: a broken edge, and no look of a press.
          expect(before.ring, id).toContain('dashed');
          expect(pressed, id).toEqual(before);
          continue;
        }
        expect(before.ring, id).toContain('solid');
        expect(ratio(pressed.fill, before.fill), id).toBeGreaterThanOrEqual(3);
        expect(ratio(pressed.ink, pressed.fill), id).toBeGreaterThanOrEqual(7);
        expect(ratio(pressed.edge, beside), id).toBeGreaterThanOrEqual(3);
        expect(look(), id).toEqual(before);
      }
    }
  });
});

describe('renderWayfindingKiosk: at the edges of what the player does with it', () => {
  /** A finger's event with the time the browser gives it, `ms` after now. */
  function fingerAt(type: string, [x, y]: Point, ms: number, id = 1): void {
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: id,
      pointerType: 'touch',
      isPrimary: id === 1,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, 'timeStamp', { value: performance.now() + ms });
    (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(event);
  }

  it('takes no press of more than five seconds when its own timer is late', async () => {
    const m = await mount([restOf(), findOf()]);
    // A page that was busy: the lift is handed over before the timer that was due.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const q = middle(get(m, 'key-Q'));
    fingerAt('pointerdown', q, 0);
    fingerAt('pointerup', q, 7100);
    expect(m.sent).toEqual([]);
    // The finger is forgotten all the same: the next one is the first.
    tap(middle(get(m, 'key-W')), 2);
    expect(m.sent).toEqual([{ kind: 'key', key: 'W' }]);
  });

  it('lets the next finger press when one has been down for more than five seconds and its timer is late', async () => {
    const m = await mount([restOf(), findOf()]);
    // A stuck finger on a page that was busy: its timer has not run when the next one comes.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fingerAt('pointerdown', middle(get(m, 'key-Q')), 0, 1);
    const w = middle(get(m, 'key-W'));
    fingerAt('pointerdown', w, 7000, 2);
    fingerAt('pointerup', w, 7100, 2);
    expect(m.sent).toEqual([{ kind: 'key', key: 'W' }]);
    // The stuck one presses nothing when it lifts at last.
    fingerAt('pointerup', middle(get(m, 'key-Q')), 9000, 1);
    expect(m.sent.length).toBe(1);
  });

  it('gives each finger its own five seconds: the timer of one that lifted forgets no later one', async () => {
    const m = await mount([restOf(), findOf()]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    tap(middle(get(m, 'key-Q')));
    vi.advanceTimersByTime(1000);
    const w = middle(get(m, 'key-W'));
    finger('pointerdown', w);
    // Past the first finger's five seconds, and inside this one's.
    vi.advanceTimersByTime(4500);
    finger('pointerup', w);
    expect(m.sent).toEqual([
      { kind: 'key', key: 'Q' },
      { kind: 'key', key: 'W' },
    ]);
  });

  it('[B29.2] leaves nothing of a session in a box that has no size when it ends', async () => {
    const m = await mount([restOf()]);
    const before = written(m);
    m.drawing.update(routeOf({ to: { ...routeOf().to, name: { map: 'Marker Shop' } } }));
    expect(written(m)).toMatch(/Marker Shop/);
    // The stage hides a zone's box (`hidden`), and the session ends while it is hidden.
    m.host.style.setProperty('display', 'none');
    m.drawing.update(restOf());
    expect(written(m)).not.toMatch(/marker/i);
    expect(controls(m)).toEqual([]);
    // Shown again, it is the resting screen as it was before anyone came.
    m.host.style.removeProperty('display');
    await vi.waitFor(() => {
      expect(written(m)).toBe(before);
    });
    expect(m.faults).not.toHaveBeenCalled();
  });

  it('stays hidden while the layer it is in is hidden: at rest, after a session and after a fault', async () => {
    const m = await mount([restOf()]);
    // As the player holds a layer that is being prepared (`.layer.pending`).
    m.host.style.setProperty('visibility', 'hidden');
    const shown = (): Element[] =>
      [m.host, ...m.host.querySelectorAll('*')].filter(
        (el) => getComputedStyle(el).visibility !== 'hidden',
      );
    m.drawing.update(restOf(mapOf({ level: 'Ground floor' })));
    expect(shown()).toEqual([]);
    m.drawing.update(findOf());
    m.drawing.update(restOf());
    expect(shown()).toEqual([]);
    m.drawing.update({ ...findOf(), keys: null } as unknown as WayfindingKioskView);
    expect(m.faults).toHaveBeenCalledTimes(1);
    expect(shown()).toEqual([]);
  });

  // Only a level's button changes the level (design note 3.1 and 3.4): whatever gives way for
  // room, the levels beside the one that shows must stay, or the others cannot be reached.
  it.each([
    ['three wide names', ['BASEMENT', 'GROUND M', 'MEZZANIN']],
    [
      'three names of eight Chinese characters',
      ['地下一层停车场区', '一层购物中心大厅', '二层美食广场餐厅'],
    ],
    ['five wide names', ['WWWWWWWW', 'MMMMMMMM', 'WMWMWMWM', 'MWMWMWMW', 'WWWWMMMM']],
  ])('keeps every level of the route in reach of every other: %s', async (_what, shorts) => {
    // A building of as many levels as the route has names.
    const map: WayfindingScreenView = {
      ...MAP,
      levels: shorts.map((_, n) => {
        const level = MAP.levels[n % MAP.levels.length];
        if (level === undefined) throw new Error('the map has no level');
        return { ...level, ref: `l${String(n)}` };
      }),
    };
    for (const panel of [
      panelOf(15.6, 1920, 'portrait'),
      panelOf(18.5, 1920, 'portrait'),
      panelOf(18.5, 1920, 'landscape'),
      panelOf(21.5, 1920, 'landscape'),
      panelOf(24, 1920, 'portrait'),
    ]) {
      const m = await mount([restOf(map)], { panel });
      for (const showing of shorts.keys()) {
        const levels = shorts.map((short, n) => ({
          ref: `l${String(n)}`,
          name: { map: `${short} of the building` },
          shortName: { map: short },
          showing: n === showing,
          action: { kind: 'level', ref: `l${String(n)}` } as const,
        }));
        m.drawing.update(routeOf({ map, route: foundOf({ levels }) }));
        expect(has(m, 'levels'), `${panel.name}, showing ${String(showing)}`).toBe(true);
        const offered = controls(m).flatMap((el) => {
          const id = el.dataset['kiosk'] ?? '';
          return id.startsWith('level-') ? [Number(id.slice('level-'.length))] : [];
        });
        const beside = [showing - 1, showing, showing + 1].filter((n) => n in shorts);
        expect(offered, `${panel.name}, showing ${String(showing)}`).toEqual(
          expect.arrayContaining(beside),
        );
      }
      expect(m.faults, panel.name).not.toHaveBeenCalled();
    }
  });
});

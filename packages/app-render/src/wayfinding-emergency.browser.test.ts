// Emergency places on a wayfinding screen and a touch kiosk as Chromium draws them (plan step
// 5.5, record 14.45). Runs in the component project, in headless Chromium.
import {
  WAYFINDING_EMERGENCY_NOTE,
  type WayfindingDirectoryRow,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { drawMap } from './wayfinding-map.ts';
import { renderWayfinding } from './wayfinding.ts';
import centre from './wayfinding-kiosk.shopping-centre.json';

const pointsOf = (text: string) =>
  text.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);
    return [x ?? NaN, y ?? NaN] as const;
  });
const at = (text: string) => pointsOf(text)[0] ?? ([NaN, NaN] as const);
const EMERGENCY = ['aed', 'first_aid', 'assembly_point'];

/** The repository's invented shopping centre, with its emergency places or without them. */
function centreView(emergency: boolean, facingDegrees = 0): WayfindingScreenView {
  return {
    facingDegrees,
    here: { ...centre.here, at: at(centre.here.at) },
    levels: centre.levels.map((level) => ({
      ...level,
      outline: level.outline.map(pointsOf),
      areas: [],
      paths: [],
      places: level.places
        .map((place) => {
          const [ref = '', kind = '', where = '', name = ''] = place.split('|');
          return { ref, name, kind: kind as 'shop', category: null, at: at(where) };
        })
        .filter((place) => emergency || !EMERGENCY.includes(place.kind)),
    })),
    directory: [],
    directoryNotListed: 0,
    code: null,
  };
}

// What is on top at a point can be asked only inside the viewport.
beforeEach(async () => {
  await page.viewport(1920, 1920);
});

const mounted: { dispose(): void; host: HTMLElement }[] = [];
afterEach(() => {
  for (const { dispose, host } of mounted.splice(0)) {
    dispose();
    host.remove();
  }
});

async function draw(view: WayfindingScreenView, width = 1920, height = 1080) {
  const host = document.createElement('div');
  host.style.setProperty('position', 'relative');
  host.style.setProperty('width', `${String(width)}px`);
  host.style.setProperty('height', `${String(height)}px`);
  document.body.append(host);
  const drawn = renderWayfinding({ ok: true, view }, { reducedMotion: true });
  host.append(drawn.element);
  mounted.push({ dispose: () => drawn.dispose(), host });
  await drawn.ready;
  return host;
}

const mapOf = (host: HTMLElement): SVGSVGElement => {
  const map = host.querySelector<SVGSVGElement>('svg[data-wayfinding="map"]');
  if (map === null) throw new Error('no map');
  return map;
};

/** What an element holds, as it is written. */
const written = (el: Element): string =>
  [...el.childNodes].map((node) => new XMLSerializer().serializeToString(node)).join('');

async function digest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 16);
}

describe('a map with no emergency place is drawn as it was', () => {
  // Of the map's SVG as the code drew it when names were first kept in their shops (CMS-174), with
  // every letter as wide as the next, so that it is the same in every font.
  beforeEach(() => {
    vi.spyOn(CanvasRenderingContext2D.prototype, 'measureText').mockImplementation(function (
      this: CanvasRenderingContext2D,
      text: string,
    ) {
      const size = Number(/([\d.]+)px/.exec(this.font)?.[1]);
      return { width: Array.from(text).length * size * 0.58 } as TextMetrics;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['landscape', 0, 1920, 1080, '1eb4f1025d5d11e2'],
    ['landscape, turned', 180, 1920, 1080, '057efc72e8956051'],
    ['portrait', 0, 1080, 1920, '22aa64cdb7cd4e12'],
  ])('%s', async (_name, facing, width, height, drawn) => {
    expect(await digest(written(mapOf(await draw(centreView(false, facing), width, height))))).toBe(
      drawn,
    );
  });
});

type Place = WayfindingScreenView['levels'][number]['places'][number];
const placeAt = (kind: string, ref: string, x: number, y: number, name = ref): Place => ({
  ref,
  name,
  kind: kind as 'shop',
  category: null,
  at: [x, y],
});
/** The centre's ground level with these places instead of its own. */
function withPlaces(places: readonly Place[]): WayfindingScreenView {
  const view = centreView(true);
  return {
    ...view,
    levels: view.levels.map((level) =>
      level.ref === view.here.level ? { ...level, places } : level,
    ),
  };
}

const signsOf = (host: HTMLElement) => [
  ...mapOf(host).querySelectorAll<SVGGraphicsElement>('[data-emergency]'),
];
const covers = (a: DOMRect, b: DOMRect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The signs another sign or "You are here" comes over, and those that are not on top. */
function hidden(host: HTMLElement): string[] {
  const signs = signsOf(host).map((el) => ({ el, box: el.getBoundingClientRect() }));
  const here = mapOf(host).querySelector('[data-wayfinding="here"]')?.getBoundingClientRect();
  return signs.flatMap(({ el, box }, n) => {
    const what = `${String(el.dataset['emergency'])} ${String(n)}`;
    const under = signs.some((other) => other.el !== el && covers(other.box, box));
    // At its left, right and lower edges: its glyph is over its middle.
    const onTop = [
      [0.1, 0.5],
      [0.9, 0.5],
      [0.5, 0.9],
    ].every(([across = 0, down = 0]) => {
      const [x, y] = [box.left + across * box.width, box.top + down * box.height];
      return document.elementsFromPoint(x, y)[0] === el;
    });
    return under || !onTop || (here !== undefined && covers(here, box)) ? [what] : [];
  });
}

describe('emergency places on the map', () => {
  it.each([
    ['landscape', 1920, 1080],
    ['portrait', 1080, 1920],
  ])('are all shown and named in the centre, %s: none is hidden', async (_name, width, height) => {
    for (const facing of [0, 90, 180, 270]) {
      const view = centreView(true, facing);
      const host = await draw(view, width, height);
      const places = view.levels.find((level) => level.ref === view.here.level)?.places ?? [];
      const names = places.filter(({ kind }) => EMERGENCY.includes(kind)).map(({ name }) => name);
      expect(names.length).toBeGreaterThanOrEqual(2);
      expect(signsOf(host)).toHaveLength(names.length);
      expect(hidden(host)).toEqual([]);
      const said = [...mapOf(host).querySelectorAll('text')].map((el) => el.textContent);
      expect(said).toEqual(expect.arrayContaining(names));
      host.remove();
    }
  });

  it('stand beside one another and "You are here" when they are at one spot', async () => {
    const [x, y] = centreView(true).here.at;
    const host = await draw(
      withPlaces([
        placeAt('assembly_point', 'Oval', x, y),
        placeAt('first_aid', 'Nurse', x, y),
        placeAt('aed', 'Lobby', x, y),
        placeAt('toilet', 'Toilets', x, y),
      ]),
    );
    expect(signsOf(host)).toHaveLength(3);
    expect(hidden(host)).toEqual([]);
  });

  it('are tied to where they are when moved far, and never across "You are here"', async () => {
    const [x, y] = centreView(true).here.at;
    const spots = Array.from({ length: 12 }, (_, n) => placeAt('aed', `AED ${String(n)}`, x, y));
    const host = await draw(withPlaces(spots));
    const here = mapOf(host).querySelector('[data-wayfinding="here"]');
    const ties = [...mapOf(host).querySelectorAll('[data-wayfinding="tie"]')];
    expect(ties.length).toBeGreaterThan(0);
    for (const tie of ties) {
      // Under the mark, whatever of it is there.
      const order = here?.compareDocumentPosition(tie) ?? 0;
      expect(order & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
      const { width, height } = tie.getBoundingClientRect();
      expect(Math.hypot(width, height)).toBeGreaterThanOrEqual(
        here?.getBoundingClientRect().width ?? NaN,
      );
    }
  });

  it.each([
    ['landscape', 1920, 1080],
    ['portrait', 1080, 1920],
  ])('keep their name, and draw no line, a metre from "You are here", %s', async (_, w, h) => {
    for (const facing of [0, 90, 180, 270]) {
      for (const [east, north] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const view = centreView(true, facing);
        const [x, y] = view.here.at;
        const aed = placeAt('aed', 'Defibrillator (AED)', x + east, y + north);
        const levels = view.levels.map((level) =>
          level.ref === view.here.level ? { ...level, places: [...level.places, aed] } : level,
        );
        const host = await draw({ ...view, levels }, w, h);
        const said = [...mapOf(host).querySelectorAll('text')].map((el) => el.textContent);
        const where = `${String(facing)}: ${String(east)}, ${String(north)}`;
        expect(said, where).toContain('You are here');
        expect(said, where).toContain('Defibrillator (AED)');
        expect(hidden(host), where).toEqual([]);
        expect(mapOf(host).querySelectorAll('[data-wayfinding="tie"]'), where).toHaveLength(0);
        host.remove();
      }
    }
  });

  it('keep their names when other names must give way', async () => {
    const [x, y] = centreView(true).here.at;
    const around = Array.from({ length: 200 }, (_, n) =>
      placeAt('information', `Shop ${String(n)}`, x + 8 * ((n % 20) - 10), y + 20 + 5 * (n / 20)),
    );
    const host = await draw(withPlaces([...around, placeAt('aed', 'Lobby', x, y + 40)]));
    const said = [...mapOf(host).querySelectorAll('text')].map((el) => el.textContent);
    expect(said).toContain('Lobby');
    expect(hidden(host)).toEqual([]);
  });

  it.each([
    [1080, 900],
    [1060, 1020],
    [900, 640],
  ])('leave the name of the one a visitor goes to off the line, at %i by %i', (width, height) => {
    const view = centreView(true);
    const level = view.levels.find(({ ref }) => ref === view.here.level);
    const aed = level?.places.find(({ kind }) => kind === 'aed');
    if (level === undefined || aed === undefined) throw new Error('no defibrillator');
    const [here, there] = [view.here.at, aed.at];
    const map = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    map.setAttribute('width', String(width));
    map.setAttribute('height', String(height));
    document.body.append(map);
    mounted.push({ dispose: () => map.remove(), host: document.createElement('div') });
    const pen = document.createElement('canvas').getContext('2d');
    const [line] = drawMap(
      map,
      view,
      level,
      { legs: [{ level: level.ref, points: [here, [here[0], there[1]], there] }] },
      { width, height, top: 0, u: 10.8 },
      aed.ref,
      (text, size, bold) => {
        if (pen === null) return 0;
        pen.font = `${bold ? '700' : '600'} ${String(size)}px sans-serif`;
        return pen.measureText(text).width;
      },
    );
    const name = [...map.querySelectorAll('text')].find((el) => el.textContent === aed.name);
    if (line === undefined || name === undefined) throw new Error('no line or no name');
    const box = name.getBoundingClientRect();
    const from = map.getBoundingClientRect();
    const long = line.getTotalLength();
    const on = Array.from({ length: 200 }, (_, n) => line.getPointAtLength((n / 199) * long));
    expect(
      on.filter(
        ({ x, y }) =>
          x + from.x > box.left &&
          x + from.x < box.right &&
          y + from.y > box.top &&
          y + from.y < box.bottom,
      ),
    ).toHaveLength(0);
    const signs = [...map.querySelectorAll('[data-emergency]')];
    expect(signs.filter((sign) => covers(sign.getBoundingClientRect(), box))).toEqual([]);
  });

  it('keep the first 100 signs apart and leave the next at its own spot', async () => {
    const [x, y] = centreView(true).here.at;
    // Seven rows of fourteen, leaving the middle clear for two signs at "You are here".
    const rows = [12, 20, 28, 65, 73, 81, 89].flatMap((north) =>
      Array.from({ length: 14 }, (_, n) =>
        placeAt('aed', `A${String(north)}-${String(n)}`, -140 + 11 * n, north),
      ),
    );
    const first = [...rows, placeAt('aed', 'Lobby', x, y), placeAt('first_aid', 'Nurse', x, y)];
    const host = await draw(withPlaces([...first, placeAt('assembly_point', 'Oval', 0, y)]));
    expect(mapOf(host).querySelector('[data-wayfinding="here"]')).not.toBeNull();
    expect(signsOf(host)).toHaveLength(101);
    expect(hidden(host)).toEqual([]);
    const names = [...mapOf(host).querySelectorAll('text')].map((el) => el.textContent);
    expect(names).toEqual(expect.arrayContaining(['You are here', 'Lobby', 'Nurse']));
    expect(names).not.toContain('Oval');
    host.remove();

    // At the first AED, sign 101 stays underneath it. The map draws the signs in reverse order.
    const crowded = await draw(withPlaces([...first, placeAt('assembly_point', 'Oval', -140, 12)]));
    expect(signsOf(crowded)).toHaveLength(101);
    expect(hidden(crowded)).toEqual(['assembly_point 0', 'aed 100']);
  });

  it('do not hold the screen up when a map has thousands', async () => {
    const many = Array.from({ length: 5000 }, (_, n) =>
      placeAt('aed', `AED ${String(n)}`, n % 70, Math.floor(n / 70)),
    );
    const began = performance.now();
    const host = await draw(withPlaces(many));
    expect(performance.now() - began).toBeLessThan(4000);
    expect(signsOf(host)).toHaveLength(5000);
  });
});

describe('emergency places in the directory', () => {
  const row = (
    ref: string,
    name: string,
    more: Partial<WayfindingDirectoryRow>,
  ): WayfindingDirectoryRow => ({
    ref,
    name,
    kind: 'shop',
    category: null,
    level: centre.here.level,
    walkMinutes: 2,
    stepFreeMinutes: 2,
    arrowDegrees: 0,
    ...more,
  });
  const directory = [
    row('a', 'Level 2 lobby', { kind: 'aed' }),
    row('b', 'First Aid', { kind: 'first_aid', category: 'health' }),
    row('c', 'Pharmacy', { category: 'health' }),
  ];
  const textOf = (el: Element | null | undefined) => el?.textContent ?? '';

  it.each([
    ['landscape', 1920, 1080],
    ['portrait', 1080, 1920],
  ])('open its first page under one plain heading, %s', async (_name, width, height) => {
    const host = await draw({ ...centreView(true), directory, code: 'x' }, width, height);
    const headings = [...host.querySelectorAll('[data-wayfinding="emergency"]')];
    expect(headings).toHaveLength(1);
    expect(textOf(headings[0])).toContain('Emergency and first aid');
    expect(textOf(headings[0])).toContain(WAYFINDING_EMERGENCY_NOTE);
    const rows = [...host.querySelectorAll('[data-wayfinding="row"]')];
    // What it is, in words and by its symbol; not twice when its name says it.
    const details = rows.map((el) => textOf(el.querySelector('[data-wayfinding="detail"]')));
    expect(details[0]).toMatch(/^Defibrillator \(AED\) · /);
    expect(details[1]).not.toMatch(/First aid/i);
    expect(
      rows.slice(0, 2).map((el) => el.querySelectorAll('[data-wayfinding="symbol"]').length),
    ).toEqual([1, 1]);
    // Nothing of the first page is cut off.
    const list = rows[0]?.parentElement;
    expect(list?.scrollHeight).toBeLessThanOrEqual((list?.clientHeight ?? 0) + 1);
  });

  it.each([
    ['landscape', 1920, 1080, null],
    ['landscape, small', 1280, 720, null],
    ['portrait', 1080, 1920, null],
    ['portrait, with a code', 1080, 1920, 'x'],
    ['landscape, small, with a code', 1280, 720, 'x'],
  ])('keep what they are and the step-free words whole, %s', async (_name, width, height, code) => {
    const base = centreView(true);
    const levels = base.levels.map((level) => ({
      ...level,
      name: 'Lower ground floor, northern car park and loading docks',
    }));
    const steps = [
      row('a', 'Level 2 lobby', { kind: 'aed', walkMinutes: 12, stepFreeMinutes: null }),
      row('b', 'Oval', { kind: 'assembly_point', walkMinutes: 12, stepFreeMinutes: 15 }),
      row('c', 'First Aid', { kind: 'first_aid', stepFreeMinutes: null }),
    ];
    const host = await draw({ ...base, levels, directory: steps, code }, width, height);
    const rows = [...host.querySelectorAll<HTMLElement>('[data-wayfinding="row"]')];
    expect(rows).toHaveLength(3);
    const whole = rows.map((el) => {
      const detail = el.querySelector('[data-wayfinding="detail"]');
      const box = detail?.getBoundingClientRect() ?? new DOMRect();
      const level = detail?.querySelector('[dir="auto"]');
      const words = document.createTreeWalker(detail?.parentElement ?? el, NodeFilter.SHOW_TEXT);
      const seen: string[] = [];
      // Each run of the words but the place's and the level's names, where it is drawn.
      for (let text = words.nextNode(); text !== null; text = words.nextNode()) {
        if (text.parentElement?.dir === 'auto') continue;
        const range = document.createRange();
        range.selectNodeContents(text);
        const said = range.getBoundingClientRect();
        expect(said.width, textOf(text.parentElement)).toBeGreaterThan(0);
        expect(said.left, textOf(text.parentElement)).toBeGreaterThanOrEqual(box.left - 0.5);
        expect(said.right, textOf(text.parentElement)).toBeLessThanOrEqual(box.right + 0.5);
        seen.push((text.textContent ?? '').replaceAll('·', '').trim());
      }
      // The level's name still shows its start, and gives way inside its own box.
      expect(level?.clientWidth).toBeGreaterThan(40);
      expect(level?.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 0.5);
      return seen;
    });
    expect(whole).toEqual([
      ['Defibrillator (AED)', 'No step-free route'],
      ['Assembly point', 'Step-free 15 min'],
      ['No step-free route'],
    ]);
    // The rows are as tall as what they say: nothing of the page is cut off.
    const list = host.querySelector('[data-wayfinding="emergency"]')?.parentElement;
    expect(list?.scrollHeight).toBeLessThanOrEqual((list?.clientHeight ?? 0) + 1);
  });

  it.each([
    ['square, with a code', 1080, 1080, 'x'],
    ['square', 1080, 1080, null],
    ['nearly wide, with a code', 1200, 1080, 'x'],
    ['small square, with a code', 720, 720, 'x'],
  ])(
    'are never cut at the foot of the list: the map gives the height, %s',
    async (_name, width, height, code) => {
      const base = centreView(true);
      const levels = base.levels.map((level) => ({
        ...level,
        name: 'Lower ground floor, northern car park and loading docks',
      }));
      // Three lines: its name, what it is and where, and that no step-free route leads there.
      const tall = row('a', 'Level 2 lobby', {
        kind: 'aed',
        walkMinutes: 12,
        stepFreeMinutes: null,
      });
      const plainHost = await draw({ ...base, code }, width, height);
      const sideOf = (host: HTMLElement) =>
        host.querySelector('[data-wayfinding="code"]')?.getBoundingClientRect().width ?? 0;
      const mapOfPlain = mapOf(plainHost).getBoundingClientRect().height;
      const codeOfPlain = sideOf(plainHost);
      plainHost.remove();
      const host = await draw({ ...base, levels, directory: [tall], code }, width, height);
      const [only] = [...host.querySelectorAll<HTMLElement>('[data-wayfinding="row"]')];
      const list = only?.parentElement;
      expect(list?.scrollHeight).toBeLessThanOrEqual((list?.clientHeight ?? 0) + 1);
      expect(only?.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        (list?.getBoundingClientRect().bottom ?? 0) + 0.5,
      );
      // The code keeps its size, and the map gives no more than a small part of its height.
      expect(sideOf(host)).toBe(codeOfPlain);
      const mapH = mapOf(host).getBoundingClientRect().height;
      expect(mapH).toBeLessThanOrEqual(mapOfPlain);
      expect(mapH).toBeGreaterThan(0.85 * mapOfPlain);
    },
  );

  it('leave room on page 1 for their heading, which is taller than any other', async () => {
    const shops = Array.from({ length: 60 }, (_, n) =>
      row(`s${String(n)}`, `Shop ${String(n)}`, { category: 'fashion' }),
    );
    // A page is filled to the last row at one height or another.
    for (let height = 900; height < 1080; height += 15) {
      const host = await draw(
        { ...centreView(true), directory: [...directory, ...shops] },
        1920,
        height,
      );
      const list = host.querySelector('[data-wayfinding="row"]')?.parentElement;
      expect(list?.scrollHeight, String(height)).toBeLessThanOrEqual((list?.clientHeight ?? 0) + 1);
      host.remove();
    }
  });

  it.each([
    ['x', 126, '126 more emergency places on the map on your phone'],
    [null, 126, '126 more emergency places not listed'],
    [null, 1, '1 more emergency place not listed'],
  ])('count those past the most a screen lists, with the code %s', async (code, more, said) => {
    const host = await draw({ ...centreView(true), directory, emergencyNotListed: more, code });
    const rest = host.querySelector('[data-wayfinding="emergency-rest"]');
    expect(textOf(rest)).toBe(said);
    // After the last of them, before any other place.
    const order = [
      ...host.querySelectorAll('[data-wayfinding="row"], [data-wayfinding="emergency-rest"]'),
    ];
    expect(order.indexOf(rest as Element)).toBe(2);
  });
});

import {
  type WayfindingPathsNotice,
  type WayfindingScreen,
  type WayfindingScreenLevel,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { div, px, setStyles, svg } from './dom.ts';
import { FONT, type AppView } from './render.ts';
import { directoryList, moreElsewhere } from './wayfinding-directory.ts';
import { givingLayout, screenLayout, type ScreenLayout } from './wayfinding-layout.ts';
import {
  codePicture,
  COLOURS,
  cut,
  isolated,
  NAME_MAX,
  PATHS_LINE,
  same,
} from './wayfinding-look.ts';
import { drawMap } from './wayfinding-map.ts';

// The wayfinding screen (CMS-117; docs/wayfinding-plan.md section 6.5, step 3.2): a level of a
// map, turned so that what is ahead of the viewer is at the top (plan section 3.5), with the
// "You are here" mark, the level's name, a directory that pages through itself, and the code.
// It draws the plain view `prepareWayfindingScreenV2` of @tinnox/domain worked out, and an
// optional level and route (the touch kiosk of phase 4, plan section 6.9).
//
// Every string of the view is the map maker's text. It reaches the page as a text node
// (`textContent`) and nothing else: never markup, an attribute name, an id, a URL or a CSS
// value. Each name has an element of its own, isolated for direction (`dir="auto"` and
// `unicode-bidi: isolate`), so a name cannot reorder the text beside it, and cut to its label
// or its row, so it cannot run over them. The code is drawn as a QR code and is nothing else:
// never a link, never fetched. No network, no style attribute, no HTML strings (package header).
//
// Here the parts are put together: the map (wayfinding-map.ts, its names wayfinding-labels.ts),
// the directory (wayfinding-directory.ts) and where each goes (wayfinding-layout.ts).

export interface WayfindingEnv {
  readonly reducedMotion: boolean;
}

/** What to show besides the resting view: another level, and a route to draw (phase 4). */
export interface WayfindingShow {
  /** A level of the view, by reference; the level of "You are here" when absent or unknown. */
  readonly level?: string | null;
  readonly route?: WayfindingScreenRoute | null;
}

/** A drawn wayfinding screen, and whether it is the map or the plain state standing in for it. */
export interface WayfindingAppView extends AppView {
  /** False when the plain state is shown, a fault of the drawing included. Settled with `ready`. */
  readonly drawn: boolean;
  /**
   * The same map with the directory of `view`, and what the screen says of closed paths. Draws
   * nothing where neither is another than before, and leaves the map alone. Never throws.
   */
  update(view: WayfindingScreenView, notice?: WayfindingPathsNotice | null): void;
}

/** Shows only that the map cannot be shown. */
function cannotShow(root: HTMLElement): void {
  root.replaceChildren();
  setStyles(root, { display: 'flex', 'align-items': 'center', 'justify-content': 'center' });
  root.append(
    div(
      { 'font-size': '5vmin', 'font-weight': '700', padding: '1em' },
      'This map cannot be shown.',
    ),
  );
}

/** The plain state for a map that cannot be shown. */
function plainState(root: HTMLElement): WayfindingAppView {
  cannotShow(root);
  return {
    element: root,
    drawn: false,
    ready: Promise.resolve(),
    update: () => undefined,
    dispose: () => undefined,
    setPage: () => undefined,
  };
}

/**
 * Draws a wayfinding screen into a new root element that fills its container (which must be
 * positioned), sized from its own box. A screen that cannot be shown says so, and only that.
 */
export function renderWayfinding(
  screen: WayfindingScreen,
  env: WayfindingEnv,
  show: WayfindingShow = {},
): WayfindingAppView {
  const root = div({
    position: 'absolute',
    inset: '0',
    overflow: 'hidden',
    'background-color': COLOURS.ground,
    color: COLOURS.ink,
    'font-family': FONT,
    'line-height': '1.2',
    'font-variant-numeric': 'tabular-nums',
  });
  const hereLevel = screen.ok
    ? screen.view.levels.find((l) => same(l.ref, screen.view.here.level))
    : undefined;
  if (!screen.ok || hereLevel === undefined) {
    return plainState(root);
  }
  try {
    return drawScreen(root, screen.view, hereLevel, env, show);
  } catch {
    // A fault of the drawing itself (a code too long for a QR code, say): the plain state.
    return plainState(root);
  }
}

/** The screen itself, once the view has the level of "You are here". May throw while it builds. */
function drawScreen(
  root: HTMLDivElement,
  view: WayfindingScreenView,
  hereLevel: WayfindingScreenLevel,
  env: WayfindingEnv,
  show: WayfindingShow,
): WayfindingAppView {
  const requested = show.level ?? null;
  const level =
    (requested === null ? undefined : view.levels.find((l) => same(l.ref, requested))) ?? hereLevel;

  const mapBox = div({ position: 'absolute', overflow: 'hidden' });
  const map = svg('svg', { preserveAspectRatio: 'xMidYMid meet' });
  map.dataset['wayfinding'] = 'map';
  setStyles(map, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    display: 'block',
  });
  const title = isolated(
    div({
      position: 'absolute',
      'font-weight': '800',
      'white-space': 'nowrap',
      overflow: 'hidden',
      'background-color': COLOURS.halo,
      'border-radius': '0.2em',
      'box-sizing': 'border-box',
    }),
    cut(level.name, NAME_MAX),
  );
  title.dataset['wayfinding'] = 'level';
  mapBox.append(map, title);

  const panel = div({
    position: 'absolute',
    display: 'flex',
    'flex-direction': 'column',
    'box-sizing': 'border-box',
    'background-color': COLOURS.panel,
    color: COLOURS.panelInk,
  });
  panel.dataset['wayfinding'] = 'directory';
  const heading = div({ 'font-weight': '800', flex: 'none' }, 'Directory');
  const paths = div({ 'font-weight': '700', flex: 'none' });
  paths.dataset['wayfinding'] = 'paths';
  let directory = directoryList(view, env.reducedMotion);
  panel.append(heading, directory.list, directory.pageMark);
  if (view.directoryNotListed > 0) {
    panel.append(
      div(
        { flex: 'none', color: COLOURS.panelSoft },
        moreElsewhere(view, view.directoryNotListed, ''),
      ),
    );
  }
  const foot = div({ flex: 'none', display: 'flex', 'align-items': 'center' });
  let code: SVGSVGElement | null = null;
  if (view.code !== null) {
    code = codePicture(view.code).picture;
    setStyles(code, { flex: 'none', display: 'block' });
    foot.append(code, div({ 'font-weight': '700' }, 'Scan for the way on your phone'));
    panel.append(foot);
  }
  root.append(mapBox, panel);

  /** Gives every part its place and its size. */
  function place({ u, ...at }: ScreenLayout): void {
    setStyles(mapBox, {
      left: '0',
      top: '0',
      width: px(at.map.width),
      height: px(at.map.height),
    });
    setStyles(panel, {
      left: px(at.directory.left),
      top: px(at.directory.top),
      width: px(at.directory.width),
      height: px(at.directory.height),
      padding: px(at.padding),
      gap: px(u),
    });
    setStyles(title, {
      left: px(at.titleEdge),
      top: px(at.titleEdge),
      'max-width': px(at.map.width - 4 * u),
      'font-size': px(at.titleFont),
      padding: `${px(0.3 * u)} ${px(1.2 * u)}`,
    });
    heading.style.setProperty('font-size', px(4 * u));
    paths.style.setProperty('font-size', px(2.8 * u));
    directory.pageMark.style.setProperty('font-size', px(2.6 * u));
    if (code !== null) {
      setStyles(code, { width: px(at.code), height: px(at.code) });
      setStyles(foot, { gap: px(2 * u), 'font-size': px(2.8 * u) });
    }
  }

  let said: WayfindingPathsNotice | null = null;
  /** Where the map was last drawn: a directory that changes is no reason to draw it again. */
  let mapAt = '';

  function draw(width: number, height: number): void {
    directory.stop();
    let layout = screenLayout(width, height);
    place(layout);
    // Two pixels over: what is short and the line are measured in whole ones.
    const line = said === null ? 0 : paths.offsetHeight + layout.u + 2;
    const giving = givingLayout(width, height, directory.measure(layout.u), line);
    if (giving !== null) {
      layout = giving;
      place(layout);
      directory.measure(layout.u);
    }
    const { u, titleRoom: top } = layout;
    const at = { ...layout.map, top, u };
    if (JSON.stringify(at) !== mapAt) drawMap(map, view, level, show.route ?? null, at);
    mapAt = JSON.stringify(at);
    directory.start();
  }

  let disposed = false;
  let drawn = true;
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));
  /** Lays the screen out once `change` is made, unless its box has no size yet. */
  function layOut(change?: () => void): boolean {
    try {
      change?.();
      const { clientWidth, clientHeight } = root;
      if (clientWidth === 0 || clientHeight === 0) return false;
      draw(clientWidth, clientHeight);
    } catch {
      // A fault while laying out: stop, and show the plain state rather than half a screen.
      drawn = false;
      stop();
      cannotShow(root);
      resolveReady();
    }
    return true;
  }
  const observer = new ResizeObserver(() => {
    if (!disposed && layOut()) resolveReady();
  });
  observer.observe(root);

  function stop(): void {
    disposed = true;
    directory.stop();
    observer.disconnect();
  }

  let listed = view;
  function update(next: WayfindingScreenView, notice: WayfindingPathsNotice | null = null): void {
    if (disposed || (next === listed && notice === said)) return;
    [listed, said] = [next, notice];
    const isLaidOut = layOut(() => {
      directory.stop();
      const fresh = directoryList(next, env.reducedMotion);
      directory.list.replaceWith(fresh.list);
      directory.pageMark.replaceWith(fresh.pageMark);
      directory = fresh;
      if (notice === null) paths.remove();
      else {
        paths.textContent = PATHS_LINE[notice];
        heading.after(paths);
      }
    });
    if (isLaidOut) return;
    // Told of the size again once there is one, also when it is the one from before.
    observer.unobserve(root);
    observer.observe(root);
  }

  return {
    element: root,
    get drawn() {
      return drawn;
    },
    ready,
    update,
    dispose: stop,
    // The directory's own paging is the screen's; the portal's page control is for the Directory app.
    setPage: () => undefined,
  };
}

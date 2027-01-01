import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import {
  type GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
// MapLibre's worker as a file of this origin (worker-src 'self'). Given to setWorkerUrl as a
// same-origin URL, MapLibre starts it with `new Worker(url, { type: 'module' })`; it builds a
// blob: or data: worker only for a URL on another origin or a page with an opaque origin, which
// this page never is.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { CATEGORY_COLOURS } from '../core/categories.ts';
import {
  boundsOf,
  boxCentre,
  heightNorthSouthM,
  levelBounds,
  levelOutlineBounds,
  mapBounds,
  recentreBounds,
  smallestAreaAt,
  widthEastWestM,
  type Bounds,
} from '../core/geometry.ts';
import {
  layerPaint,
  LEVEL_SOURCES,
  LIVE_SOURCE,
  destinationArea,
  levelFeatures,
  liveFeatures,
  NOT_A_SHOP,
  ROUTE_ARROW_IMAGE,
  routeColours,
  STEP_ARROW_IMAGE,
  SHOP_DOOR_M,
  wayfindingStyle,
  type Palette,
} from '../core/map-style.ts';
import {
  fitInsets,
  FIT_MARGIN,
  LEVEL_MAX_ZOOM,
  ROUTE_MAX_ZOOM,
  ROUTE_SIDE_ROOM,
  roomBeside,
  shiftClear,
  type Box,
  type Insets,
} from '../core/map-fit.ts';
import {
  amenityDetail,
  amenityRank,
  boxesMeet,
  declutter,
  detailOnLevel,
  labelDetail,
  nameFits,
  metresPerPixel,
  placeSigns,
  spotAt,
  type LabelBox,
  type LabelDetail,
  type Spot,
} from '../core/map-symbols.ts';
import type { MarkerView, SessionView } from '../core/session.ts';
import { el } from './dom.ts';
import {
  drawRouteArrow,
  placeMarker,
  pinMarker,
  zoomControl,
  type PlaceMarker,
} from './map-markers.ts';
// The map's own stylesheet, as a same-origin file: imported plainly, Vite's dev server would add
// it as an inline <style>, which style-src 'self' refuses.
import mapStylesheet from './map-view.css?url';

type PaintPropertyName = Parameters<MapLibreMap['setPaintProperty']>[1];
type PaintPropertyValue = Parameters<MapLibreMap['setPaintProperty']>[2];

// The thin MapLibre layer over the view of src/core/session.ts: it draws, and decides nothing.

setWorkerUrl(workerUrl);

function addStylesheet(): HTMLLinkElement {
  const there = document.querySelector<HTMLLinkElement>('link[data-map-stylesheet]');
  if (there !== null) return there;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = mapStylesheet;
  link.dataset.mapStylesheet = '';
  document.head.append(link);
  return link;
}

export interface MapView {
  /**
   * Draws a view: the level it names (its areas, paths and places), the route and the chosen step
   * on that level, the trail, the accuracy circle, the position dot and the marked places. A new
   * level is fitted to what it holds, or to the route on it.
   */
  show(view: SessionView): void;
  /**
   * Fits the map to the route on the level on screen, or to the level when there is none, and to
   * the position dot with either. North stays up.
   */
  recentre(view: SessionView): void;
  /** Fits the map to the chosen step's line, when it is on the level on screen. */
  focusStep(view: SessionView): void;
  /** Which places a press can choose now: the buttons of the others say that they cannot be. */
  setChoosable(choosable: (ref: string) => boolean): void;
}

/** How far the ring round what has the focus reaches, in pixels: its offset and its width. */
const FOCUS_RING_PX = 6;

/** Room kept between a shop's label and its walls, in pixels. */
const LABEL_INSET_PX = 8;

/** From a marker's place, its upper edge, down to the middle of an emergency symbol. */
const SIGN_MIDDLE_PX = 16;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const boxesOf = (id: string): readonly DOMRect[] => [
  ...(document.getElementById(id)?.getClientRects() ?? []),
];

/** Where a line for no internet is: the few words on a phone, the sentence on any screen. */
function offlineLines(): readonly DOMRect[] {
  return [...boxesOf('offline-tag'), ...boxesOf('offline-note')];
}

/** Whether a press is on a line for no internet, which lies over the map and lets it through. */
function onOfflineLine({ clientX: x, clientY: y }: MouseEvent): boolean {
  return offlineLines().some(
    (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
  );
}

function asLngLatBounds(bounds: Bounds): [[number, number], [number, number]] {
  return [
    [bounds[0][0], bounds[0][1]],
    [bounds[1][0], bounds[1][1]],
  ];
}

/**
 * Creates the map in `container`, fitted to the map's bounds, north up, or returns null when the
 * browser cannot create it (no WebGL). The page then works without a map. A tap on a place's
 * marker, or inside a shop, is told to `onPlaceTapped`; what it then means is the page's to say.
 */
export function createMapView(
  container: HTMLElement,
  checked: CheckedWayfindingMap,
  onPlaceTapped: (ref: string) => void,
  // The logos a map names are files beside it, which only the files mode has: through a link
  // nothing serves them (plan 5.2.1), and asking would be a request for each that can only fail.
  // `onFailed`: the map will not be drawn after all (below).
  { logos, onFailed }: { readonly logos: boolean; readonly onFailed?: () => void } = {
    logos: false,
  },
): MapView | null {
  const map = checked.map;
  const stylesheet = addStylesheet();
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const palette = (): Palette => (darkQuery.matches ? 'dark' : 'light');
  const whole = mapBounds(map);
  let view: MapLibreMap;
  try {
    view = new MapLibreMap({
      container,
      // Built in src/core/map-style.ts without importing maplibre-gl, so it is typed loosely
      // there; MapLibre validates it when the map is created (validateStyle).
      style: wayfindingStyle(palette()) as unknown as StyleSpecification,
      ...(whole === null
        ? {}
        : { bounds: asLngLatBounds(whole), fitBoundsOptions: { padding: FIT_MARGIN } }),
      // The drawing's own name for a screen reader: the part of the page it is in is "Map".
      locale: { 'Map.Title': 'Map drawing' },
      // No third-party data is shown, so there is nothing to attribute.
      attributionControl: false,
      maplibreLogo: false,
      // North up: no rotation or tilt by any gesture or key.
      bearing: 0,
      pitch: 0,
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      rollEnabled: false,
      reduceMotion: prefersReducedMotion(),
      maxZoom: 21,
    });
  } catch (error) {
    console.warn('The map could not be created', error);
    return null;
  }
  view.touchZoomRotate.disableRotation();
  view.keyboard.disableRotation();
  // An error before the map has ever been drawn: there will be no map. That is MapLibre's worker,
  // a file of its own, not arriving after the page's script (a poor signal), which otherwise
  // leaves an empty map and no word. Once the map has been drawn an error is logged, as before.
  let drawn = false;
  void view.once('load').then(() => {
    drawn = true;
  });
  view.on('error', (event) => {
    console.warn('Map error', event.error);
    if (!drawn) onFailed?.();
  });
  view.addControl(zoomControl(), 'bottom-right');
  // The arrows along the route and the chosen step, drawn in code: the style names no sprite, so
  // nothing is fetched.
  const arrowImages = () => {
    const { casing, stepArrow } = routeColours(palette());
    return [
      [ROUTE_ARROW_IMAGE, drawRouteArrow(casing)],
      [STEP_ARROW_IMAGE, drawRouteArrow(stepArrow)],
    ] as const;
  };
  const addArrows = () => {
    for (const [id, image] of arrowImages()) {
      if (!view.hasImage(id)) view.addImage(id, image, { pixelRatio: 2 });
    }
  };
  view.on('styleimagemissing', addArrows);

  // Every place has a marker (a shop's badge and name, or an amenity's symbol), its text set with
  // textContent, needing no glyphs; only those of the level on screen are shown, by the size of
  // each shop on screen. A shop's label stands in the middle of its shop (the area its place lies
  // in or touches: the place is often the door), and its width is measured once, from that area.
  interface Label {
    readonly marker: PlaceMarker;
    readonly onMap: Marker;
    readonly levelKey: string;
    readonly kind: WayfindingPlaceKindV2;
    readonly ref: string;
    /** The place itself, where the destination's pin stands. */
    readonly at: [number, number];
    /** Where the marker stands: the middle of its shop, or the place. */
    readonly anchor: [number, number];
    readonly widthM: number | null;
    readonly heightM: number | null;
    /** How far an emergency symbol is moved off its place, in pixels, to part it from another. */
    moved: readonly [number, number];
    shown: LabelDetail | null;
  }
  const labels = new Map<string, Label>();
  // The place of each shop's area, for a tap inside the shop; the first place when two share one.
  const placeOfArea = new Map<unknown, string>();
  for (const place of map.places.features) {
    const [lon, lat] = place.geometry.coordinates;
    const marker = placeMarker(logos ? place.properties : { ...place.properties, logo: undefined });
    const area = marker.amenity
      ? null
      : smallestAreaAt(
          map,
          place.properties.level,
          place.geometry.coordinates,
          NOT_A_SHOP,
          SHOP_DOOR_M,
        );
    const middle = area === null ? null : boxCentre(area.geometry.coordinates);
    marker.element.hidden = true;
    if (area !== null && !placeOfArea.has(area)) placeOfArea.set(area, place.properties.ref);
    const onMap = new Marker({
      element: marker.element,
      anchor: middle === null ? 'top' : 'center',
    }).setLngLat(middle ?? [lon, lat]);
    labels.set(wayfindingRefKey(place.properties.ref), {
      marker,
      onMap,
      ref: place.properties.ref,
      anchor: middle ?? [lon, lat],
      levelKey: wayfindingRefKey(place.properties.level),
      kind: place.properties.kind,
      at: [lon, lat],
      widthM: area === null ? null : widthEastWestM(area.geometry.coordinates),
      heightM: area === null ? null : heightNorthSouthM(area.geometry.coordinates),
      moved: [0, 0],
      shown: null,
    });
    onMap.addTo(view);
    // Enter, Space or a screen reader: a finger or a mouse presses the map (below), which must not
    // take this for a press on what is drawn at its corner.
    marker.element.addEventListener('click', (event) => {
      event.stopPropagation();
      onPlaceTapped(place.properties.ref);
    });
    marker.element.addEventListener('keydown', (event) => goAlong(event, marker.element));
    marker.element.addEventListener('focus', () => {
      if (!keeping) bringIntoSight(marker.element);
    });
  }
  const placesOnLevel = new Map<string, number>();
  for (const label of labels.values()) {
    placesOnLevel.set(label.levelKey, (placesOnLevel.get(label.levelKey) ?? 0) + 1);
  }
  const paintMarkers = () => {
    const colours = CATEGORY_COLOURS[palette()];
    for (const label of labels.values()) {
      label.marker.paint(label.marker.category === null ? null : colours[label.marker.category]);
    }
    pin.paint(routeColours(palette()).destination);
  };

  const pin = pinMarker();
  const pinMarkerOnMap = new Marker({ element: pin.element, anchor: 'bottom' });
  let pinShown = false;
  paintMarkers();

  const dot = el('div', { className: 'position-dot' });
  dot.setAttribute('aria-hidden', 'true');
  const position = new Marker({ element: dot });
  let positionShown = false;

  let styleReady = false;
  let latest: SessionView | null = null;
  let drawnLevel: string | null = null;

  // What covers the map: the level pills, the sheet pulled up over its lower edge, the trip card
  // and the bar of buttons when the page is scrolled under them, the sentence for no internet on a
  // wide screen, and whatever part of the map is
  // off the screen. A fit lands in the rest (src/core/map-fit.ts). The zoom buttons are small and
  // sit in a corner, as in the mockup: keeping a whole edge clear for them would shrink every
  // level.
  const padding = () => {
    const box = (node: Element): Box => {
      const r = node.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const covers = [
      document.getElementById('level-picker'),
      document.getElementById('sheet'),
      document.getElementById('trip'),
      document.querySelector('.actions'),
      document.getElementById('offline-tag'),
      document.getElementById('offline-note'),
    ].flatMap((node) =>
      node instanceof HTMLElement && !node.hidden && node.getClientRects().length > 0
        ? [box(node)]
        : [],
    );
    const mapBox = box(container);
    const screen = document.documentElement;
    const rem = parseFloat(getComputedStyle(screen).fontSize);
    return fitInsets(
      mapBox,
      covers,
      { width: screen.clientWidth, height: screen.clientHeight },
      rem,
    );
  };
  const fitTo = (bounds: Bounds, maxZoom: number, sideRoom = 0, inset = padding()) => {
    view.fitBounds(asLngLatBounds(bounds), {
      padding: { ...inset, left: inset.left + sideRoom, right: inset.right + sideRoom },
      bearing: 0,
      maxZoom,
      animate: !prefersReducedMotion(),
    });
  };
  /**
   * The padding for a route, with room for the names of its two ends beside a line for no internet,
   * as far as the map has it. A name is taken as it will be drawn: as large as the phone's letters
   * make it at the zoom of the fit. The destination comes first: the trip's card names the start.
   */
  const routePadding = (target: SessionView, bounds: Bounds): Insets => {
    let inset = padding();
    const from = container.getBoundingClientRect();
    const lines = offlineLines()
      .filter((line) => boxesMeet(line, from))
      .map(({ left, top, right, bottom }) => ({
        left: left - from.left,
        top: top - from.top,
        right: right - from.left,
        bottom: bottom - from.top,
      }));
    if (lines.length === 0 || target.shownLevelRef === null) return inset;
    const below = Math.max(0, from.bottom - document.documentElement.clientHeight);
    const shownLevel = wayfindingRefKey(target.shownLevelRef);
    for (const ref of [target.destinationRef, target.startRef]) {
      const end = ref === null ? undefined : labels.get(wayfindingRefKey(ref));
      if (end?.levelKey !== shownLevel) continue;
      const [left, right] = [inset.left + ROUTE_SIDE_ROOM, inset.right + ROUTE_SIDE_ROOM];
      const zoom = view.cameraForBounds(asLngLatBounds(bounds), {
        padding: { ...inset, left, right },
        bearing: 0,
        maxZoom: ROUTE_MAX_ZOOM,
      })?.zoom;
      if (zoom === undefined) return inset;
      const [[west, south], [east, north]] = bounds;
      const perDegree = (512 * 2 ** zoom) / 360;
      let [wide, high] = [0, 0];
      keepFocus(false, () => {
        setLabels(target, zoom);
        ({ offsetWidth: wide, offsetHeight: high } = end.marker.element);
        setLabels(target);
      });
      // Where this end is once the map is fitted, from the map's top left.
      const [lon, lat] = end.anchor;
      const x = (left + from.width - right) / 2 + (lon - (west + east) / 2) * perDegree;
      const y =
        (inset.top + from.height - inset.bottom) / 2 -
        ((lat - (south + north) / 2) * perDegree) / Math.cos((lat * Math.PI) / 180);
      const up = end.widthM === null ? y : y - high / 2;
      const name = { left: x - wide / 2, top: up, right: x + wide / 2, bottom: up + high };
      inset = roomBeside(inset, shiftClear(name, lines, from.height), from.height, below);
    }
    return inset;
  };
  // True while the view is the page's own fit, not one the visitor panned or zoomed: then a
  // change of the map's size fits again.
  let autoFitted = false;
  // A fit waits for the next frame, so that it measures the page after what moved it (a picker
  // closing, the page scrolling to the map), and for the map to have a size and its style: the
  // first fit on load is the one that matters most.
  let pendingFit: (() => void) | null = null;
  let fitFrame = 0;
  const sized = () => container.clientWidth > 0 && container.clientHeight > 0;
  const runPendingFit = () => {
    if (pendingFit === null || !styleReady || !sized()) return;
    const run = pendingFit;
    pendingFit = null;
    view.resize();
    run();
  };
  const schedule = (run: () => void) => {
    pendingFit = run;
    if (fitFrame !== 0) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      runPendingFit();
    });
  };
  const fitNow = (target: SessionView) => {
    const dotAt: WayfindingCoordinate | null =
      target.marker === null ? null : [target.marker.lon, target.marker.lat];
    // The route with its destination's shop, so the shop is in view whole, not cut at its door.
    const shop = destinationArea(map, target);
    // The start's too while a line for no internet lies over the map: the start's name stands in
    // the middle of its shop, and would be under the line with the route itself clear of it.
    const mapBox = container.getBoundingClientRect();
    const startShop = offlineLines().some((line) => boxesMeet(line, mapBox))
      ? destinationArea(map, { ...target, destinationRef: target.startRef })
      : null;
    const route =
      target.drawing.routeLines.length === 0
        ? []
        : [
            ...target.drawing.routeLines.flat(),
            ...(shop?.geometry.coordinates[0] ?? []),
            ...(startShop?.geometry.coordinates[0] ?? []),
          ];
    // A level is fitted by its outline (the building's floor), so it fills the map.
    const level =
      target.shownLevelRef === null
        ? null
        : (levelOutlineBounds(map, target.shownLevelRef) ?? levelBounds(map, target.shownLevelRef));
    const bounds = recentreBounds(route.length === 0 ? null : route, dotAt, level ?? whole, whole);
    if (bounds === null) return;
    if (route.length === 0) fitTo(bounds, LEVEL_MAX_ZOOM);
    else fitTo(bounds, ROUTE_MAX_ZOOM, ROUTE_SIDE_ROOM, routePadding(target, bounds));
    autoFitted = true;
  };
  /**
   * Fits the route's part on the level on screen, with its destination's shop and the dot, or
   * the level's outline when there is no route there.
   */
  const fit = (target: SessionView) => schedule(() => fitNow(latest ?? target));

  /**
   * The names round the emergency symbols, once every label has its size: theirs first, each
   * unless it would lie on another of them, then a name or a symbol that would lie on one of
   * theirs is left out. The start and the destination keep their own.
   */
  const giveWay = (signs: readonly Spot[], marked: readonly (string | null)[]) => {
    // Read all at once, before anything is written, so that the page is laid out once.
    const sizes = new Map(
      [...labels].flatMap(([ref, label]) => {
        if (label.shown === null || label.shown === 'none') return [];
        const { element } = label.marker;
        const mark = element.firstElementChild;
        if (!(mark instanceof HTMLElement)) return [];
        const { x, y } = view.project(label.anchor);
        const [width, height] = [element.offsetWidth, element.offsetHeight];
        const left = x + label.moved[0];
        // A shop's label is about its middle; any other hangs from its place.
        const top = y + label.moved[1] - (label.widthM === null ? 0 : height / 2);
        const box = (wide: number, high: number): LabelBox => ({
          left: left - wide / 2,
          top,
          right: left + wide / 2,
          bottom: top + high,
        });
        const badge = box(mark.offsetWidth, mark.offsetHeight);
        return [[ref, { label, badge, full: box(width, height) }] as const];
      }),
    );
    const taken = signs.flatMap(({ id }) => sizes.get(id)?.badge ?? []);
    const set = (label: Label, detail: LabelDetail) => {
      label.shown = detail;
      label.marker.show(detail);
    };
    for (const { id } of signs) {
      const size = sizes.get(id);
      if (size === undefined || size.label.shown !== 'full') continue;
      // Its name alone: its own symbol is taken already.
      const name = { ...size.full, top: size.badge.bottom };
      if (marked.includes(id) || !taken.some((box) => boxesMeet(box, name))) taken.push(name);
      else set(size.label, 'badge');
    }
    for (const [ref, { label, badge, full }] of sizes) {
      if (marked.includes(ref) || isWayfindingEmergencyKind(label.kind)) continue;
      const covers = (box: LabelBox) => taken.some((other) => boxesMeet(other, box));
      if (covers(badge)) set(label, 'none');
      else if (label.shown === 'full' && covers(full)) set(label, 'badge');
    }
  };

  /**
   * What the zoom buttons, the level pills and the sheet cover, in pixels of the map, `up` from
   * where it is: for the symbols, whose middles are SIGN_MIDDLE_PX under the places they are
   * reckoned by.
   */
  const covered = (up: number): LabelBox[] => {
    const from = container.getBoundingClientRect();
    return [
      container.querySelector('.map-zoom'),
      document.getElementById('level-picker'),
      document.getElementById('sheet'),
    ].flatMap((node) => {
      if (node === null || node.getClientRects().length === 0) return [];
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return {
        left: left - from.left,
        top: top - from.top - up,
        right: right - from.left,
        bottom: bottom - from.top - up,
      };
    });
  };

  /** The labels as they are at the map's zoom, or as they would be at another. */
  const setLabels = (target: SessionView, zoom = view.getZoom()) => {
    const shown = target.shownLevelRef === null ? null : wayfindingRefKey(target.shownLevelRef);
    const destination =
      target.destinationRef === null ? null : wayfindingRefKey(target.destinationRef);
    const start = target.startRef === null ? null : wayfindingRefKey(target.startRef);
    // A shop's name is fitted inside its shop: the label may be as wide as the shop, less a
    // margin; a name that is wider (one long word) or taller than the shop is set smaller, and
    // hidden, badge kept, when it does not fit even so. Writes and reads are batched, so the page
    // is laid out twice a frame at most, not once a label.
    const fitting: { label: Label; heightPx: number; marked: boolean }[] = [];
    // Symbols that would sit on one another (a toilet beside the accessible one, a gate beside
    // its kiosk): the first by AMENITY_PRIORITY shows, the other when zooming in parts them.
    const spots: Spot[] = [];
    // The emergency symbols, which are parted from one another instead: none of them is hidden.
    const signs: Spot[] = [];
    const isSign = (label: Label) => isWayfindingEmergencyKind(label.kind);
    for (const [ref, label] of labels) {
      const marked = ref === destination || ref === start;
      const detail: LabelDetail =
        shown === null || label.levelKey !== shown
          ? 'none'
          : detailOnLevel(
              label.marker.amenity !== null
                ? amenityDetail(label.marker.amenity, zoom, marked)
                : labelDetail(zoom, label.at[1], label.widthM, label.heightM, marked),
              placesOnLevel.get(label.levelKey) ?? 0,
            );
      // Every marker that stands at its place, not in a shop of its own, may sit on another.
      if (label.widthM === null && detail !== 'none') {
        const point = view.project(label.at);
        const rank = amenityRank(label.kind, marked);
        (isSign(label) ? signs : spots).push({ id: ref, x: point.x, y: point.y, rank });
      }
      if (detail === 'full' && label.widthM !== null && label.heightM !== null) {
        const perPixel = metresPerPixel(zoom, label.at[1]);
        label.marker.setRoom(Math.max(0, label.widthM / perPixel - LABEL_INSET_PX));
        label.marker.setSmall(false);
        fitting.push({ label, heightPx: label.heightM / perPixel - LABEL_INSET_PX, marked });
        label.shown = detail;
        label.marker.show(detail);
      } else if (detail !== label.shown) {
        label.shown = detail;
        label.marker.show(detail);
      }
      label.marker.element.classList.toggle('is-destination', ref === destination);
      label.marker.element.classList.toggle('is-start', ref === start);
    }
    const hide = (ref: string) => {
      const label = labels.get(ref);
      if (label === undefined) return;
      label.shown = 'none';
      label.marker.show('none');
    };
    const placed = placeSigns(
      signs,
      spots.filter(({ rank }) => rank < 0),
      signs.length === 0 ? [] : covered(SIGN_MIDDLE_PX),
    );
    const placedById = new Map(placed.map((spot) => [spot.id, spot]));
    for (const { id, x, y } of signs) {
      const label = labels.get(id);
      const spot = placedById.get(id);
      if (spot === undefined) hide(id);
      else if (label !== undefined) {
        label.moved = [spot.x - x, spot.y - y];
        label.onMap.setOffset([spot.x - x, spot.y - y]);
      }
    }
    for (const ref of declutter(spots, undefined, placed)) hide(ref);
    const tooBig = fitting.filter(
      ({ label, heightPx }) => !nameFits(label.marker.measure(), heightPx),
    );
    for (const { label } of tooBig) label.marker.setSmall(true);
    const stillTooBig = tooBig.filter(
      ({ label, heightPx }) => !nameFits(label.marker.measure(), heightPx),
    );
    for (const { label, marked } of stillTooBig) {
      // A start or a destination keeps its name, small, whatever the room.
      if (marked) continue;
      label.shown = 'badge';
      label.marker.show('badge');
    }
    if (placed.length > 0) giveWay(placed, [destination, start]);
    // The pin stands at the destination when it is on the level on screen.
    const end = destination === null ? undefined : labels.get(destination);
    if (end === undefined || end.levelKey !== shown) {
      if (pinShown) pinMarkerOnMap.remove();
      pinShown = false;
    } else {
      pinMarkerOnMap.setLngLat(end.at);
      if (!pinShown) pinMarkerOnMap.addTo(view);
      pinShown = true;
    }
  };

  /** Where a label that is shown is drawn, in pixels of the map: its badge, or its symbol. */
  const spotOf = (label: Label): { readonly x: number; readonly y: number } => {
    const point = view.project(label.anchor);
    const down = isWayfindingEmergencyKind(label.kind) ? SIGN_MIDDLE_PX : 0;
    return { x: point.x + label.moved[0], y: point.y + label.moved[1] + down };
  };

  // The places on the map with a keyboard: one of those in sight is the stop of the Tab key, and
  // the arrow keys go to the next to that side.
  let tabStop: HTMLElement | null = null;
  const setTabStop = (element: HTMLElement | null) => {
    if (tabStop !== null) tabStop.tabIndex = -1;
    tabStop = element;
    if (tabStop !== null) tabStop.tabIndex = 0;
  };
  const inSight = () => {
    const over = covered(0);
    // The lines for no internet cover what is not an emergency symbol. The sentence, held at the
    // screen's foot, comes down with the page: what it covers at the page's end cannot be brought
    // clear of it. The few words go with the map (below): what is wholly under them stays there.
    const from = container.getBoundingClientRect();
    const { scrollHeight, clientHeight, scrollTop } = document.documentElement;
    const below = Math.max(0, scrollHeight - clientHeight - scrollTop);
    const notes = boxesOf('offline-note').map(({ left, top, right, bottom }) => ({
      left: left - from.left,
      top: top - from.top + below,
      right: right - from.left,
      bottom: bottom - from.top + below,
    }));
    // For a shop the strip under it as well: a label with its middle there has its badge under the
    // sentence. A symbol there is in sight.
    const notesOfShop = notes.map((note) => ({ ...note, bottom: Infinity }));
    const [tag] = boxesOf('offline-tag');
    const isUnderTag = (element: HTMLElement) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return (
        tag !== undefined &&
        left >= tag.left &&
        right <= tag.right &&
        top >= tag.top &&
        bottom <= tag.bottom
      );
    };
    return [...labels.values()].flatMap((label) => {
      if (label.shown === null || label.shown === 'none') return [];
      const spot = spotOf(label);
      const { x } = spot;
      const emergency = isWayfindingEmergencyKind(label.kind);
      // Any other symbol hangs from its place as well, and is tapped there (below).
      const hangs = label.widthM === null && !emergency;
      const y = spot.y + (hangs ? SIGN_MIDDLE_PX : 0);
      const seen =
        x >= 0 &&
        x <= container.clientWidth &&
        y >= 0 &&
        y <= container.clientHeight &&
        ![...over, ...(emergency ? [] : label.widthM === null ? notes : notesOfShop)].some(
          (box) => x > box.left && x < box.right && y > box.top && y < box.bottom,
        ) &&
        (emergency || !isUnderTag(label.marker.element));
      return seen ? [{ element: label.marker.element, x, y }] : [];
    });
  };
  const goAlong = (event: KeyboardEvent, from: HTMLElement) => {
    const [axis, step] =
      event.key === 'ArrowRight'
        ? (['x', 1] as const)
        : event.key === 'ArrowLeft'
          ? (['x', -1] as const)
          : event.key === 'ArrowDown'
            ? (['y', 1] as const)
            : event.key === 'ArrowUp'
              ? (['y', -1] as const)
              : [null, 0];
    if (axis === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // The map would pan.
    event.preventDefault();
    event.stopPropagation();
    const other = axis === 'x' ? 'y' : 'x';
    const order = inSight().sort((a, b) => a[axis] - b[axis] || a[other] - b[other]);
    const next = order[order.findIndex(({ element }) => element === from) + step]?.element;
    if (next === undefined) return;
    setTabStop(next);
    next.focus({ preventScroll: true });
  };
  /** The page scrolled so that a place with the focus is seen, whatever of the map is not. */
  const bringIntoSight = (element: HTMLElement) => {
    container.scrollIntoView({ block: 'nearest' });
    // The map can be taller than the screen, and is then not moved by that.
    element.scrollIntoView({ block: 'nearest' });
    // That also scrolled the map's own box, with the zoom buttons in it. MapLibre puts it back a
    // frame later: too late for a second arrow, and for what is measured below.
    container.scrollTo(0, 0);
    if (element.classList.contains('is-emergency')) return;
    const box = element.getBoundingClientRect();
    // The sentence only: the few words over a phone's map go with it.
    const line = boxesOf('offline-note').find((over) => boxesMeet(over, box));
    if (line !== undefined) window.scrollBy(0, box.bottom + FOCUS_RING_PX - line.top);
  };
  let keeping = false;
  /**
   * Sets labels, and keeps the focus of one of them. Who had it is read first: a browser takes it
   * from a hidden element as soon as the page is laid out. A place that is gone gives it to the
   * map; with the map at rest, one that is out of sight does as well, and one in sight is the stop
   * of the Tab key.
   */
  const keepFocus = (atRest: boolean, set: () => void) => {
    const held = [...labels.values()].find(
      ({ marker }) => marker.element === document.activeElement,
    )?.marker.element;
    set();
    const seen = atRest ? inSight().map(({ element }) => element) : [];
    if (held !== undefined) {
      const gone = held.hidden || (atRest && !seen.includes(held));
      const holder = gone ? view.getCanvas() : held;
      keeping = true;
      if (document.activeElement !== holder) holder.focus({ preventScroll: true });
      keeping = false;
    }
    if (!atRest) return;
    const stop = held ?? tabStop;
    setTabStop(seen.find((element) => element === stop) ?? seen[0] ?? null);
  };
  const relabel = (target: SessionView, atRest: boolean) =>
    keepFocus(atRest, () => setLabels(target));

  const draw = (target: SessionView) => {
    const live = view.getSource<GeoJSONSource>(LIVE_SOURCE);
    if (live === undefined) return;
    if (target.shownLevelRef !== null && target.shownLevelRef !== drawnLevel) {
      const data = levelFeatures(map, target.shownLevelRef, placeOfArea);
      for (const name of LEVEL_SOURCES) {
        // The collections are built by levelFeatures as plain GeoJSON.
        void view.getSource<GeoJSONSource>(name)?.setData(data[name]);
      }
      drawnLevel = target.shownLevelRef;
    }
    void live.setData(liveFeatures(target, map));
  };

  // A tap: the marker under it, else the shop it is inside. Markers take no pointer events (a pan
  // may start on one), so the tap comes from the map, and never at the end of a drag.
  view.on('click', (event) => {
    if (latest === null || latest.shownLevelRef === null) return;
    // People tap a message to put it away: that chooses nothing of what the message hides. The
    // emergency symbols are drawn over it, and are pressed as ever.
    const onLine = onOfflineLine(event.originalEvent);
    const spots: Spot[] = [];
    for (const [id, label] of labels) {
      if (label.shown === null || label.shown === 'none') continue;
      if (onLine && !isWayfindingEmergencyKind(label.kind)) continue;
      spots.push({ id, ...spotOf(label), rank: 0 });
    }
    const tapped = spotAt(spots, event.point.x, event.point.y);
    const marker = tapped === null ? undefined : labels.get(tapped);
    if (marker !== undefined) {
      onPlaceTapped(marker.ref);
      return;
    }
    if (onLine) return;
    const area = smallestAreaAt(
      map,
      latest.shownLevelRef,
      [event.lngLat.lng, event.lngLat.lat],
      NOT_A_SHOP,
    );
    const ref = area === null ? undefined : placeOfArea.get(area);
    if (ref !== undefined) onPlaceTapped(ref);
  });

  // The map follows its box (the page changes its height when a picker opens), and fits again
  // while the view is still the page's own fit.
  view.on('movestart', (event: { originalEvent?: unknown }) => {
    if (event.originalEvent !== undefined) autoFitted = false;
  });
  new ResizeObserver(() => {
    if (!sized()) return;
    view.resize();
    if (pendingFit !== null) runPendingFit();
    else if (autoFitted && latest !== null) fit(latest);
  }).observe(container);

  /** The layers and the arrows in the colours of the scheme as it is; nothing with no style. */
  const repaint = () => {
    if (!styleReady) return;
    for (const [layer, paint] of Object.entries(layerPaint(palette()))) {
      for (const [name, value] of Object.entries(paint)) {
        // Names and values come from layerPaint, the table the style was built from.
        view.setPaintProperty(layer, name as PaintPropertyName, value as PaintPropertyValue);
      }
    }
    for (const [id, image] of arrowImages()) {
      if (view.hasImage(id)) view.updateImage(id, image);
    }
  };
  /** The style is there: what was asked of the map meanwhile is drawn. */
  const onStyleReady = () => {
    styleReady = true;
    addArrows();
    repaint();
    if (latest !== null) {
      draw(latest);
      relabel(latest, true);
    }
    runPendingFit();
  };
  view.once('load', onStyleReady);
  // The browser may drop the map's drawing (a phone put away) and give it back later. MapLibre has
  // no style in between, and then makes it again as it was, whatever has changed since.
  view.on('webglcontextlost', () => {
    styleReady = false;
  });
  view.on('webglcontextrestored', () => {
    view.once('style.load', onStyleReady);
  });
  // Labels follow the zoom as it changes, once a frame, so they never pile up mid-pinch.
  let labelFrame = 0;
  view.on('zoom', () => {
    if (labelFrame !== 0) return;
    labelFrame = requestAnimationFrame(() => {
      labelFrame = 0;
      if (latest === null) return;
      relabel(latest, false);
    });
  });

  // And once the map has come to rest, for the emergency symbols that something then covers.
  view.on('moveend', () => {
    if (latest === null) return;
    relabel(latest, true);
  });

  // A name is measured to be fitted in its shop, so what was measured before the stylesheet came
  // is measured again: else names lie on one another until the visitor zooms.
  stylesheet.addEventListener('load', () => {
    if (latest !== null) relabel(latest, !view.isMoving());
  });

  darkQuery.addEventListener('change', repaint);
  darkQuery.addEventListener('change', paintMarkers);

  const showDot = (marker: MarkerView | null) => {
    if (marker === null) {
      if (positionShown) position.remove();
      positionShown = false;
      return;
    }
    dot.classList.toggle('is-stale', marker.stale || marker.indoors);
    position.setLngLat([marker.lon, marker.lat]);
    if (!positionShown) position.addTo(view);
    positionShown = true;
  };

  return {
    show(next) {
      // Asked for here and not where the level is drawn, which waits for the style: of what is asked
      // meanwhile (this, a route, a step) the last is the one fitted.
      if (next.shownLevelRef !== null && next.shownLevelRef !== latest?.shownLevelRef) fit(next);
      latest = next;
      if (styleReady) draw(next);
      showDot(next.marker);
      relabel(next, !view.isMoving());
    },
    recentre(next) {
      fit(next);
    },
    focusStep(next) {
      const step = next.drawing.step;
      if (step === null) return;
      const bounds = boundsOf(step.line.length > 0 ? step.line : [step.point]);
      if (bounds === null) return;
      schedule(() => {
        fitTo(bounds, ROUTE_MAX_ZOOM);
        autoFitted = false;
      });
    },
    setChoosable(choosable) {
      for (const { marker, ref } of labels.values()) {
        if (choosable(ref)) marker.element.removeAttribute('aria-disabled');
        else marker.element.setAttribute('aria-disabled', 'true');
      }
    },
  };
}

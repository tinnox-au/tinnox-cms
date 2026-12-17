import {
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
  SHOP_DOOR_M,
  wayfindingStyle,
  type Palette,
} from '../core/map-style.ts';
import {
  fitInsets,
  FIT_MARGIN,
  LEVEL_MAX_ZOOM,
  ROUTE_MAX_ZOOM,
  type Box,
} from '../core/map-fit.ts';
import {
  amenityDetail,
  amenityRank,
  declutter,
  labelDetail,
  nameFits,
  metresPerPixel,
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

function addStylesheet(): void {
  if (document.querySelector('link[data-map-stylesheet]') !== null) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = mapStylesheet;
  link.dataset.mapStylesheet = '';
  document.head.append(link);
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
}

/** Room kept between a shop's label and its walls, in pixels. */
const LABEL_INSET_PX = 8;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function asLngLatBounds(bounds: Bounds): [[number, number], [number, number]] {
  return [
    [bounds[0][0], bounds[0][1]],
    [bounds[1][0], bounds[1][1]],
  ];
}

/**
 * Creates the map in `container`, fitted to the map's bounds, north up, or returns null when the
 * browser cannot create it (no WebGL). The page then works without a map.
 */
export function createMapView(
  container: HTMLElement,
  checked: CheckedWayfindingMap,
): MapView | null {
  const map = checked.map;
  addStylesheet();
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
  view.on('error', (event) => console.warn('Map error', event.error));
  view.addControl(zoomControl(), 'bottom-right');
  // The arrow along the route, drawn in code: the style names no sprite, so nothing is fetched.
  const addArrow = () => {
    if (!view.hasImage(ROUTE_ARROW_IMAGE)) {
      view.addImage(ROUTE_ARROW_IMAGE, drawRouteArrow(routeColours(palette()).casing), {
        pixelRatio: 2,
      });
    }
  };
  view.on('styleimagemissing', (event: { id: string }) => {
    if (event.id === ROUTE_ARROW_IMAGE) addArrow();
  });

  // Every place has a marker (a shop's badge and name, or an amenity's symbol), its text set with
  // textContent, needing no glyphs; only those of the level on screen are shown, by the size of
  // each shop on screen. A shop's label stands in the middle of its shop (the area its place lies
  // in or touches: the place is often the door), and its width is measured once, from that area.
  interface Label {
    readonly marker: PlaceMarker;
    readonly levelKey: string;
    readonly kind: WayfindingPlaceKindV2;
    /** The place itself, where the destination's pin stands. */
    readonly at: [number, number];
    readonly widthM: number | null;
    readonly heightM: number | null;
    shown: LabelDetail | null;
  }
  const labels = new Map<string, Label>();
  for (const place of map.places.features) {
    const [lon, lat] = place.geometry.coordinates;
    const marker = placeMarker(place.properties);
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
    labels.set(wayfindingRefKey(place.properties.ref), {
      marker,
      levelKey: wayfindingRefKey(place.properties.level),
      kind: place.properties.kind,
      at: [lon, lat],
      widthM: area === null ? null : widthEastWestM(area.geometry.coordinates),
      heightM: area === null ? null : heightNorthSouthM(area.geometry.coordinates),
      shown: null,
    });
    new Marker({ element: marker.element, anchor: middle === null ? 'top' : 'center' })
      .setLngLat(middle ?? [lon, lat])
      .addTo(view);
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
  // and the bar of buttons when the page is scrolled under them, and whatever part of the map is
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
    ].flatMap((node) =>
      node instanceof HTMLElement && !node.hidden && node.getClientRects().length > 0
        ? [box(node)]
        : [],
    );
    const mapBox = box(container);
    const screen = document.documentElement;
    return fitInsets(mapBox, covers, { width: screen.clientWidth, height: screen.clientHeight });
  };
  const fitTo = (bounds: Bounds, maxZoom: number) => {
    view.fitBounds(asLngLatBounds(bounds), {
      padding: padding(),
      bearing: 0,
      maxZoom,
      animate: !prefersReducedMotion(),
    });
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
    const route =
      target.drawing.routeLines.length === 0
        ? []
        : [...target.drawing.routeLines.flat(), ...(shop?.geometry.coordinates[0] ?? [])];
    // A level is fitted by its outline (the building's floor), so it fills the map.
    const level =
      target.shownLevelRef === null
        ? null
        : (levelOutlineBounds(map, target.shownLevelRef) ?? levelBounds(map, target.shownLevelRef));
    const bounds = recentreBounds(route.length === 0 ? null : route, dotAt, level ?? whole);
    if (bounds === null) return;
    fitTo(bounds, route.length === 0 ? LEVEL_MAX_ZOOM : ROUTE_MAX_ZOOM);
    autoFitted = true;
  };
  /**
   * Fits the route's part on the level on screen, with its destination's shop and the dot, or
   * the level's outline when there is no route there.
   */
  const fit = (target: SessionView) => schedule(() => fitNow(latest ?? target));

  const setLabels = (target: SessionView) => {
    const zoom = view.getZoom();
    const shown = target.shownLevelRef === null ? null : wayfindingRefKey(target.shownLevelRef);
    const destination =
      target.destinationRef === null ? null : wayfindingRefKey(target.destinationRef);
    const start = target.startRef === null ? null : wayfindingRefKey(target.startRef);
    // A shop's name is fitted inside its shop: the label may be as wide as the shop, less a
    // margin; a name that is wider (one long word) or taller than the shop is set smaller, and
    // hidden, badge kept, when it does not fit even so. Writes and reads are batched, so the page
    // is laid out twice a frame at most, not once a label.
    const fitting: { label: Label; heightPx: number; marked: boolean }[] = [];
    // Amenity symbols that would sit on one another (a toilet beside the accessible one): the
    // first by AMENITY_PRIORITY shows, the other when zooming in parts them.
    const spots: Spot[] = [];
    for (const [ref, label] of labels) {
      const marked = ref === destination || ref === start;
      const detail: LabelDetail =
        shown === null || label.levelKey !== shown
          ? 'none'
          : label.marker.amenity !== null
            ? amenityDetail(label.marker.amenity, zoom, marked)
            : labelDetail(zoom, label.at[1], label.widthM, label.heightM, marked);
      if (label.marker.amenity !== null && detail !== 'none') {
        const point = view.project(label.at);
        spots.push({ id: ref, x: point.x, y: point.y, rank: amenityRank(label.kind, marked) });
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
    for (const ref of declutter(spots)) {
      const label = labels.get(ref);
      if (label === undefined) continue;
      label.shown = 'none';
      label.marker.show('none');
    }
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

  const draw = (target: SessionView) => {
    const live = view.getSource<GeoJSONSource>(LIVE_SOURCE);
    if (live === undefined) return;
    if (target.shownLevelRef !== null && target.shownLevelRef !== drawnLevel) {
      const data = levelFeatures(map, target.shownLevelRef);
      for (const name of LEVEL_SOURCES) {
        // The collections are built by levelFeatures as plain GeoJSON.
        void view.getSource<GeoJSONSource>(name)?.setData(data[name]);
      }
      drawnLevel = target.shownLevelRef;
      fit(target);
    }
    void live.setData(liveFeatures(target, map));
  };

  // The map follows its box (the page changes its height when a picker opens), and fits again
  // while the view is still the page's own fit.
  view.on('movestart', (event: { originalEvent?: unknown }) => {
    if (event.originalEvent !== undefined) autoFitted = false;
  });
  new ResizeObserver(() => {
    if (!sized()) return;
    view.resize();
    if (pendingFit !== null) runPendingFit();
    else if (autoFitted && latest !== null && styleReady) fit(latest);
  }).observe(container);

  view.once('load', () => {
    styleReady = true;
    addArrow();
    if (latest !== null) {
      draw(latest);
      setLabels(latest);
    }
    runPendingFit();
  });
  // Labels follow the zoom as it changes, once a frame, so they never pile up mid-pinch.
  let labelFrame = 0;
  view.on('zoom', () => {
    if (labelFrame !== 0) return;
    labelFrame = requestAnimationFrame(() => {
      labelFrame = 0;
      if (latest !== null) setLabels(latest);
    });
  });

  darkQuery.addEventListener('change', () => {
    if (!styleReady) return;
    for (const [layer, paint] of Object.entries(layerPaint(palette()))) {
      for (const [name, value] of Object.entries(paint)) {
        // Names and values come from layerPaint, the table the style was built from.
        view.setPaintProperty(layer, name as PaintPropertyName, value as PaintPropertyValue);
      }
    }
    if (view.hasImage(ROUTE_ARROW_IMAGE)) {
      view.updateImage(ROUTE_ARROW_IMAGE, drawRouteArrow(routeColours(palette()).casing));
    }
  });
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
      latest = next;
      if (styleReady) draw(next);
      showDot(next.marker);
      setLabels(next);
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
  };
}

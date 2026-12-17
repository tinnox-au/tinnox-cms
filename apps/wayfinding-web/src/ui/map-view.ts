import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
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
  levelBounds,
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
  levelFeatures,
  liveFeatures,
  NOT_A_SHOP,
  ROUTE_ARROW_IMAGE,
  routeColours,
  SHOP_DOOR_M,
  wayfindingStyle,
  type Palette,
} from '../core/map-style.ts';
import { amenityDetail, labelDetail, type LabelDetail } from '../core/map-symbols.ts';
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

const FIT_PADDING = 40;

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
        : { bounds: asLngLatBounds(whole), fitBoundsOptions: { padding: FIT_PADDING } }),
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
    /** The place itself, where the destination's pin stands. */
    readonly at: [number, number];
    readonly widthM: number | null;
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
      at: [lon, lat],
      widthM: area === null ? null : widthEastWestM(area.geometry.coordinates),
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

  const fit = (target: SessionView) => {
    const dotAt: WayfindingCoordinate | null =
      target.marker === null ? null : [target.marker.lon, target.marker.lat];
    const route = target.drawing.routeLines.flat();
    const level = target.shownLevelRef === null ? null : levelBounds(map, target.shownLevelRef);
    const bounds = recentreBounds(route.length === 0 ? null : route, dotAt, level ?? whole);
    if (bounds === null) return;
    view.fitBounds(asLngLatBounds(bounds), {
      padding: FIT_PADDING,
      bearing: 0,
      maxZoom: 19,
      animate: !prefersReducedMotion(),
    });
  };

  const setLabels = (target: SessionView) => {
    const zoom = view.getZoom();
    const shown = target.shownLevelRef === null ? null : wayfindingRefKey(target.shownLevelRef);
    const destination =
      target.destinationRef === null ? null : wayfindingRefKey(target.destinationRef);
    const start = target.startRef === null ? null : wayfindingRefKey(target.startRef);
    for (const [ref, label] of labels) {
      const marked = ref === destination || ref === start;
      const detail: LabelDetail =
        shown === null || label.levelKey !== shown
          ? 'none'
          : label.marker.amenity !== null
            ? amenityDetail(label.marker.amenity, zoom, marked)
            : labelDetail(zoom, label.at[1], label.widthM, marked);
      if (detail !== label.shown) {
        label.shown = detail;
        label.marker.show(detail);
      }
      label.marker.element.classList.toggle('is-destination', ref === destination);
      label.marker.element.classList.toggle('is-start', ref === start);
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

  view.once('load', () => {
    styleReady = true;
    addArrow();
    if (latest !== null) {
      draw(latest);
      setLabels(latest);
    }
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
      view.fitBounds(asLngLatBounds(bounds), {
        padding: FIT_PADDING,
        bearing: 0,
        maxZoom: 19,
        animate: !prefersReducedMotion(),
      });
    },
  };
}

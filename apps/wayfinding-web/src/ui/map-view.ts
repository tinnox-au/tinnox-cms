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
import { boundsOf, levelBounds, mapBounds, recentreBounds, type Bounds } from '../core/geometry.ts';
import {
  layerPaint,
  LEVEL_SOURCES,
  LIVE_SOURCE,
  levelFeatures,
  liveFeatures,
  wayfindingStyle,
  type Palette,
} from '../core/map-style.ts';
import type { MarkerView, SessionView } from '../core/session.ts';
import { el } from './dom.ts';

type PaintPropertyName = Parameters<MapLibreMap['setPaintProperty']>[1];
type PaintPropertyValue = Parameters<MapLibreMap['setPaintProperty']>[2];

// The thin MapLibre layer over the view of src/core/session.ts: it draws, and decides nothing.

setWorkerUrl(workerUrl);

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

/** Place names show from this zoom (about one floor); a start and a destination always show. */
const LABEL_ZOOM = 17;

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

function placeLabel(name: string, kind: string): HTMLElement {
  const label = el('div', { className: `place-label place-label--${kind}`, text: name });
  label.setAttribute('aria-hidden', 'true');
  return label;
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
  // Place names as DOM markers: their text is set with textContent, and they need no glyphs.
  // Every place has one; only those of the level on screen are shown.
  const labels = new Map<string, { element: HTMLElement; levelRef: string }>();
  for (const place of map.places.features) {
    const label = placeLabel(place.properties.name, place.properties.kind);
    label.hidden = true;
    labels.set(place.properties.ref, { element: label, levelRef: place.properties.level });
    new Marker({ element: label, anchor: 'top', offset: [0, 8] })
      .setLngLat([place.geometry.coordinates[0], place.geometry.coordinates[1]])
      .addTo(view);
  }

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
    for (const [ref, label] of labels) {
      const marked = ref === target.destinationRef || ref === target.startRef;
      label.element.hidden = !(
        shown !== null &&
        wayfindingRefKey(label.levelRef) === shown &&
        (marked || zoom >= LABEL_ZOOM)
      );
      label.element.classList.toggle('is-destination', ref === target.destinationRef);
      label.element.classList.toggle('is-start', ref === target.startRef);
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
    void live.setData(liveFeatures(target));
  };

  view.once('load', () => {
    styleReady = true;
    if (latest !== null) {
      draw(latest);
      setLabels(latest);
    }
  });
  view.on('zoomend', () => {
    if (latest !== null) setLabels(latest);
  });

  darkQuery.addEventListener('change', () => {
    if (!styleReady) return;
    for (const [layer, paint] of Object.entries(layerPaint(palette()))) {
      for (const [name, value] of Object.entries(paint)) {
        // Names and values come from layerPaint, the table the style was built from.
        view.setPaintProperty(layer, name as PaintPropertyName, value as PaintPropertyValue);
      }
    }
  });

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

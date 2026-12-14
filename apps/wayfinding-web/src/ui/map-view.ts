import { type WayfindingCoordinate, type WayfindingMap } from '@tinnox/contracts';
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
import { mapBounds, recentreBounds, type Bounds } from '../core/geometry.ts';
import {
  layerPaint,
  LIVE_SOURCE,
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
  /** Draws the route, trail, accuracy circle, position dot and chosen place of a view. */
  show(view: SessionView): void;
  /**
   * Fits the map to the route, or to the whole map when there is no route, and to the position
   * dot with either. North stays up.
   */
  recentre(view: SessionView): void;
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

function placeLabel(name: string, kind: string): HTMLElement {
  const label = el('div', { className: `place-label place-label--${kind}`, text: name });
  label.setAttribute('aria-hidden', 'true');
  return label;
}

/**
 * Creates the map in `container`, fitted to the map's bounds, north up, or returns null when the
 * browser cannot create it (no WebGL). The page then works without a map.
 */
export function createMapView(container: HTMLElement, map: WayfindingMap): MapView | null {
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const palette = (): Palette => (darkQuery.matches ? 'dark' : 'light');
  const whole = mapBounds(map);
  let view: MapLibreMap;
  try {
    view = new MapLibreMap({
      container,
      // Built in src/core/map-style.ts without importing maplibre-gl, so it is typed loosely
      // there; MapLibre validates it when the map is created (validateStyle).
      style: wayfindingStyle(map, palette()) as unknown as StyleSpecification,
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
  const labels = new Map<string, HTMLElement>();
  for (const place of map.places.features) {
    const label = placeLabel(place.properties.name, place.properties.kind);
    labels.set(place.properties.name, label);
    new Marker({ element: label, anchor: 'top', offset: [0, 8] })
      .setLngLat(place.geometry.coordinates)
      .addTo(view);
  }

  const dot = el('div', { className: 'position-dot' });
  dot.setAttribute('aria-hidden', 'true');
  const position = new Marker({ element: dot });
  let positionShown = false;

  let styleReady = false;
  let pending: SessionView | null = null;
  const draw = (latest: SessionView) => {
    const source = view.getSource<GeoJSONSource>(LIVE_SOURCE);
    if (source === undefined) return;
    void source.setData(liveFeatures(latest));
  };
  view.once('load', () => {
    styleReady = true;
    if (pending !== null) draw(pending);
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
    dot.classList.toggle('is-stale', marker.stale);
    position.setLngLat([marker.lon, marker.lat]);
    if (!positionShown) position.addTo(view);
    positionShown = true;
  };

  const fit = (latest: SessionView) => {
    const dotAt: WayfindingCoordinate | null =
      latest.marker === null ? null : [latest.marker.lon, latest.marker.lat];
    const target = recentreBounds(latest.route?.coordinates ?? null, dotAt, whole);
    if (target === null) return;
    view.fitBounds(asLngLatBounds(target), {
      padding: FIT_PADDING,
      bearing: 0,
      maxZoom: 19,
      animate: !prefersReducedMotion(),
    });
  };

  return {
    show(latest) {
      pending = latest;
      if (styleReady) draw(latest);
      showDot(latest.marker);
      for (const [name, label] of labels) {
        label.classList.toggle('is-destination', name === latest.destinationName);
      }
    },
    recentre(latest) {
      fit(latest);
    },
  };
}

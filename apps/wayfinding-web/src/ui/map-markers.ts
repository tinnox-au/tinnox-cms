import {
  isWayfindingEmergencyKind,
  wayfindingEmergencyLabel,
  type WayfindingCategoryV2,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import type { IControl, Map as MapLibreMap } from 'maplibre-gl';
import type { CategoryColours } from '../core/categories.ts';
import {
  amenitySymbol,
  initialsOf,
  type AmenitySymbol,
  type GlyphShape,
  type LabelDetail,
  type MeasuredLabel,
} from '../core/map-symbols.ts';
import { logoAddress } from '../platform/map-source.ts';
import { el } from './dom.ts';

// The DOM the map draws itself: a shop's badge and name, an amenity's symbol, the destination
// pin, the zoom buttons and the route's arrow image. The page's content policy refuses inline
// style attributes and inline handlers, so colours are set through CSSOM (style.setProperty),
// looks by the classes of map-view.css, and events by addEventListener. Text is textContent.

const SVG = 'http://www.w3.org/2000/svg';

function svg(viewBox: string, className: string): SVGSVGElement {
  const node = document.createElementNS(SVG, 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('class', className);
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('focusable', 'false');
  return node;
}

function glyph(shapes: readonly GlyphShape[]): SVGSVGElement {
  const node = svg('0 0 24 24', 'map-glyph');
  for (const shape of shapes) {
    const child = document.createElementNS(SVG, shape.tag);
    if (shape.tag === 'path') {
      child.setAttribute('d', shape.d);
      if (shape.fill === true) child.setAttribute('class', 'is-filled');
    } else {
      child.setAttribute('cx', String(shape.cx));
      child.setAttribute('cy', String(shape.cy));
      child.setAttribute('r', String(shape.r));
      child.setAttribute('class', 'is-filled');
    }
    node.append(child);
  }
  return node;
}

export interface PlaceMarker {
  readonly element: HTMLElement;
  /** The amenity's symbol, or null for a shop (a badge and a name). */
  readonly amenity: AmenitySymbol | null;
  readonly category: WayfindingCategoryV2 | null;
  /** Shows nothing, the badge (or symbol) alone, or the name with it. */
  show(detail: LabelDetail): void;
  /** Colours a shop by its category in the palette on screen; null for the default colours. */
  paint(colours: CategoryColours | null): void;
  /** The widest the label may be, in pixels: its shop's width, less a margin. */
  setRoom(widthPx: number): void;
  /** Sets the name in a smaller size, for a shop it does not fit at its own. */
  setSmall(small: boolean): void;
  /** The name's and the label's size as laid out, for nameFits. Reads the layout. */
  measure(): MeasuredLabel;
}

interface PlaceFields {
  readonly ref: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly name: string;
  readonly category?: WayfindingCategoryV2 | undefined;
  readonly logo?: string | undefined;
}

/**
 * The badge's content: the initials at once, swapped for the logo once it has loaded, so a badge
 * is never a blank circle while its image is on the way. A logo that fails leaves the initials.
 */
function badgeContent(name: string, logo: string | undefined): HTMLElement {
  const initials = el('span', { className: 'map-shop__initials', text: initialsOf(name) });
  if (logo === undefined) return initials;
  const image = el('img', { className: 'map-shop__logo' });
  image.alt = '';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.draggable = false;
  image.addEventListener('load', () => initials.replaceWith(image), { once: true });
  image.src = logoAddress(logo);
  return initials;
}

/**
 * The marker of one place: an amenity's dark round symbol, or a shop's round badge (its logo, or
 * the initials of its name) with the name under it. Its accessible name is the place's name; what
 * is drawn inside is hidden from assistive technology, which hears the name once.
 */
export function placeMarker(place: PlaceFields): PlaceMarker {
  const amenity = amenitySymbol(place.kind);
  const category = place.category ?? null;
  const name = el('span', { className: 'map-marker__name', text: place.name });
  name.setAttribute('aria-hidden', 'true');
  let root: HTMLElement;
  if (amenity !== null) {
    const symbol = el('span', { className: 'map-amenity__symbol' });
    symbol.setAttribute('aria-hidden', 'true');
    if (amenity.glyph !== null) symbol.append(glyph(amenity.glyph));
    else symbol.textContent = amenity.text;
    symbol.classList.toggle('is-long', (amenity.text ?? '').length > 2);
    root = el('div', { className: `map-amenity map-amenity--${place.kind}` }, [symbol, name]);
    root.classList.toggle('is-emergency', isWayfindingEmergencyKind(place.kind));
  } else {
    const badge = el('span', { className: 'map-shop__badge' }, [
      badgeContent(place.name, place.logo),
    ]);
    badge.setAttribute('aria-hidden', 'true');
    root = el('div', { className: 'map-shop' }, [badge, name]);
    root.classList.toggle('is-major', category === 'major');
  }
  root.setAttribute('role', 'img');
  const what = wayfindingEmergencyLabel(place);
  root.setAttribute('aria-label', what === null ? place.name : `${place.name}, ${what}`);
  root.title = place.name;
  return {
    element: root,
    amenity,
    category,
    show(detail) {
      root.hidden = detail === 'none';
      root.classList.toggle('is-full', detail === 'full');
    },
    setRoom(widthPx) {
      root.style.setProperty('--map-label-width', `${Math.floor(widthPx)}px`);
    },
    setSmall(small) {
      root.classList.toggle('is-small', small);
    },
    measure() {
      return {
        scrollWidth: name.scrollWidth,
        // Its label's: the name's own box is never narrower than its longest word.
        clientWidth: root.clientWidth,
        height: root.offsetHeight,
      };
    },
    paint(colours) {
      if (colours === null) {
        root.style.removeProperty('--map-ink');
        root.style.removeProperty('--map-fill');
      } else {
        root.style.setProperty('--map-ink', colours.ink);
        root.style.setProperty('--map-fill', colours.fill);
      }
    },
  };
}

/** The destination's pin: a drop with a white ring, its point on the place. */
export function pinMarker(): { readonly element: HTMLElement; paint(colour: string): void } {
  const shape = svg('0 0 34 44', 'map-pin__shape');
  const drop = document.createElementNS(SVG, 'path');
  drop.setAttribute(
    'd',
    'M17 2C8.7 2 2 8.5 2 16.6 2 27.6 17 42 17 42s15-14.4 15-25.4C32 8.5 25.3 2 17 2z',
  );
  drop.setAttribute('class', 'map-pin__drop');
  const hole = document.createElementNS(SVG, 'circle');
  hole.setAttribute('cx', '17');
  hole.setAttribute('cy', '16.5');
  hole.setAttribute('r', '5.5');
  hole.setAttribute('class', 'map-pin__hole');
  shape.append(drop, hole);
  const element = el('div', { className: 'map-pin' }, [shape]);
  element.setAttribute('aria-hidden', 'true');
  return {
    element,
    paint(colour) {
      element.style.setProperty('--map-pin', colour);
    },
  };
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** CMS-214 trial. A fresh map always starts in 2D. */
export function viewControl(setRaised: (raised: boolean) => void): IControl {
  const group = el('div', { className: 'maplibregl-ctrl map-view-switch' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Map view');
  const flat = el('button', { text: '2D' });
  const raised = el('button', { text: '3D' });
  for (const button of [flat, raised]) {
    button.type = 'button';
    button.setAttribute('aria-pressed', String(button === flat));
    button.addEventListener('click', () => {
      flat.setAttribute('aria-pressed', String(button === flat));
      raised.setAttribute('aria-pressed', String(button === raised));
      setRaised(button === raised);
    });
    group.append(button);
  }
  return { onAdd: () => group, onRemove: () => group.remove() };
}

/** Zoom in and zoom out buttons, 44 pixels square, for those who cannot pinch. */
export function zoomControl(): IControl {
  let container: HTMLElement | null = null;
  return {
    onAdd(map: MapLibreMap) {
      const button = (label: string, sign: string, zoom: () => void) => {
        const mark = el('span', { text: sign });
        mark.setAttribute('aria-hidden', 'true');
        const node = el('button', { className: 'map-zoom__button' }, [mark]);
        node.type = 'button';
        node.setAttribute('aria-label', label);
        node.addEventListener('click', zoom);
        return node;
      };
      const options = () => ({ animate: !prefersReducedMotion() });
      container = el('div', { className: 'maplibregl-ctrl map-zoom' }, [
        button('Zoom in', '+', () => map.zoomIn(options())),
        button('Zoom out', '−', () => map.zoomOut(options())),
      ]);
      container.setAttribute('role', 'group');
      container.setAttribute('aria-label', 'Zoom');
      return container;
    },
    onRemove() {
      container?.remove();
      container = null;
    },
  };
}

/** The arrow's image: 40 by 40 device pixels, given to MapLibre at a pixel ratio of 2. */
const ARROW_PX = 40;

/**
 * A chevron pointing east, drawn on a canvas in `colour`: MapLibre turns it along the route's
 * line, so it points the way the route goes. Drawn in code, so nothing is fetched. A browser
 * that gives no 2D context gets a transparent pixel, and the route shows without arrows.
 */
export function drawRouteArrow(colour: string):
  | ImageData
  | {
      width: number;
      height: number;
      data: Uint8Array;
    } {
  const canvas = document.createElement('canvas');
  canvas.width = ARROW_PX;
  canvas.height = ARROW_PX;
  const context = canvas.getContext('2d');
  if (context === null) return { width: 1, height: 1, data: new Uint8Array(4) };
  context.strokeStyle = colour;
  context.lineWidth = 6;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(14, 9);
  context.lineTo(26, 20);
  context.lineTo(14, 31);
  context.stroke();
  return context.getImageData(0, 0, ARROW_PX, ARROW_PX);
}

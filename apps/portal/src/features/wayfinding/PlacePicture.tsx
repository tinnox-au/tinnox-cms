import { wayfindingRefKey, type WayfindingCoordinate } from '@tinnox/contracts';
import {
  wayfindingMapMetres,
  type CheckedWayfindingMap,
  type WayfindingMapPoint,
} from '@tinnox/domain';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  bothPut,
  handlesOf,
  isPut,
  withCorner,
  type AreaDrawing,
  type Handle,
} from '../../lib/areaDrawing.ts';
import type { Point } from '../../lib/wayfindingFloorPlan.ts';
import type { PlaceRow } from '../../lib/wayfindingPlaces.ts';
import { Button, cx, IconButton } from '../../ui/index.ts';
import { Minus, Plus } from '../../ui/icons.ts';
import { useFloorPlan } from './useFloorPlan.tsx';
import './places.css';

export interface PlacePictureProps {
  readonly map: CheckedWayfindingMap['map'];
  /** The rooms and other areas as the draft draws them. */
  readonly areas: CheckedWayfindingMap['map']['areas'];
  readonly levelRef: string;
  readonly areaRef?: string | null;
  readonly onMatchStart?: () => void;
  /** Every place as the draft leaves it. */
  readonly rows: readonly PlaceRow[];
  readonly selectedRef: string | null;
  /** The places the draft changes, by key. */
  readonly changed: ReadonlySet<string>;
  /** Nothing may be moved now (a save is on its way): a press then only selects or scrolls. */
  readonly locked: boolean;
  /** A place is being added: a click anywhere, on another place too, says where it stands. */
  readonly placing: boolean;
  readonly onPlace: (to: WayfindingCoordinate) => void;
  /** A room is being drawn: a click puts its corner, and no place is selected or moved. */
  readonly drawing: {
    readonly state: AreaDrawing;
    readonly onChange: (state: AreaDrawing) => void;
    /** Shown right under the picture. `held` is where a corner is while it is dragged. */
    readonly panel: (held: WayfindingMapPoint | null) => ReactNode;
  } | null;
  readonly onSelect: (ref: string) => void;
  /** The place was let go here. The caller keeps the move or says why not. */
  readonly onMove: (ref: string, to: WayfindingCoordinate) => void;
}

/** Movement under this many CSS px is a click. */
const THRESHOLD_PX = 3;
/** How near a press must be to a place to mean it, in CSS px. */
const HIT_PX = 16;
/** The same of a finger to a corner: 44 px across. The active one may be taken from beside it. */
const CORNER_HIT_PX = 22;
const HELD_HIT_PX = 32;
/** A place moves in steps of this many metres: finer than a door, coarser than a hand's shake. */
const STEP_M = 0.1;
const ZOOMS = [1, 2, 4, 8, 16] as const;
/** With more places than this in the picture only the selected one is named: zoom in for the rest. */
const NAMES_UP_TO = 200;
/** About how wide a letter and how high a line of a name is, in CSS px. */
const LETTER_PX = 6.8;
const LINE_PX = 14;

interface Press {
  readonly pointerId: number;
  /** The place pressed, or null for the ground. */
  readonly place: PlaceRow | null;
  /** The corner pressed of a room that is being drawn. */
  readonly corner: Handle | null;
  /** The press moves the place, or the picture; a touch elsewhere only taps. */
  readonly drags: boolean;
  readonly client: Point;
  readonly centre: Point;
  moved: boolean;
}

const steps = (metres: number): number => Math.round(metres / STEP_M) * STEP_M;

/** The size the picture is drawn at in CSS px: marks keep their size when it zooms. */
function useSize() {
  const [size, setSize] = useState({ width: 640, height: 440 });
  const measure = useCallback((element: SVGSVGElement | null) => {
    if (element === null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width = 0, height = 0 } = entry?.contentRect ?? {};
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { size, measure };
}

/**
 * On which side of its mark each name goes, in order: the right, else the left, else nowhere,
 * so no name covers another, a mark, or the edge of the picture. All in CSS px.
 */
function placeNames(
  places: readonly { readonly ref: string; readonly name: string; readonly at: Point }[],
  width: number,
): ReadonlyMap<string, 'start' | 'end'> {
  const taken: { left: number; right: number; y: number; ref: string }[] = places.map(
    ({ ref, at }) => ({ ref, left: at.x - 8, right: at.x + 8, y: at.y }),
  );
  const sides = new Map<string, 'start' | 'end'>();
  for (const { ref, name, at } of places) {
    const long = name.length * LETTER_PX;
    for (const side of ['start', 'end'] as const) {
      const left = side === 'start' ? at.x + 10 : at.x - 10 - long;
      const right = left + long;
      const free =
        left >= 0 &&
        right <= width &&
        taken.every(
          (other) =>
            other.ref === ref ||
            other.right < left ||
            other.left > right ||
            Math.abs(other.y - at.y) >= LINE_PX,
        );
      if (!free) continue;
      sides.set(ref, side);
      taken.push({ ref: '', left, right, y: at.y });
      break;
    }
  }
  return sides;
}

/**
 * One level of a map being edited: its outline, areas, paths and places, hidden ones too, in the
 * metres the checker measures in. A press on a place selects it, and dragging it moves it; a
 * press on the ground moves the picture (with a mouse or a pen: a finger scrolls the page, and
 * drags only the place already selected). While a place is being added, a click or a tap puts it
 * there, and nothing else is selected or moved. While a room is drawn a click puts its corner, a
 * tap only marks where one could go, and a drag moves a corner by as much as the pointer moved, so
 * that a finger can lie beside it. A cancelled drag changes nothing: a second finger, Escape and a
 * pointer the browser takes away all cancel it. Nothing here takes focus: the list and the fields
 * beside it are the keyboard's way to everything the pointer does here.
 *
 * Drawn by React, so a name of the map is text and never markup.
 */
export function PlacePicture({
  map,
  areas: allAreas,
  levelRef,
  areaRef = null,
  onMatchStart,
  rows,
  selectedRef,
  changed,
  locked,
  placing,
  onPlace,
  drawing,
  onSelect,
  onMove,
}: PlacePictureProps) {
  const metres = useMemo(() => wayfindingMapMetres(map), [map]);
  const pointOf = useCallback(
    (coordinate: readonly [number, number]): Point => {
      const { eastM, northM } = metres.pointOf(coordinate);
      return { x: eastM, y: -northM };
    },
    [metres],
  );
  const drawn = useMemo(() => {
    const line = (points: readonly (readonly [number, number])[]) =>
      points
        .map((point) => {
          const { x, y } = pointOf(point);
          return `${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .join(' L');
    const shape = (rings: readonly (readonly (readonly [number, number])[])[]) =>
      rings.map((ring) => `M${line(ring)}Z`).join('');
    const level = map.levels.features.find(({ properties }) => properties.ref === levelRef);
    const outline = level?.geometry.coordinates ?? [];
    const corners = outline.flat().map(pointOf);
    const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
    const least = (values: readonly number[]) => values.reduce((a, b) => Math.min(a, b), Infinity);
    const most = (values: readonly number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity);
    const box = { left: least(xs), right: most(xs), top: least(ys), bottom: most(ys) };
    const areas = new Map<string, string>();
    for (const { properties, geometry } of allAreas.features) {
      if (properties.level === levelRef) areas.set(properties.ref, shape(geometry.coordinates));
    }
    return {
      outline: shape(outline),
      areas: [...areas.values()].join(''),
      areasByRef: areas,
      paths: (['public', 'hidden'] as const).map((audience) => ({
        audience,
        d: map.paths.features
          .filter(
            ({ properties }) => properties.level === levelRef && properties.audience === audience,
          )
          .map(({ geometry }) => `M${line(geometry.coordinates)}`)
          .join(''),
      })),
      middle: { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 },
      wide: box.right - box.left,
      high: box.bottom - box.top,
    };
  }, [map, allAreas, levelRef, pointOf]);

  const area = areaRef === null ? undefined : drawn.areasByRef.get(areaRef);
  const plan = useFloorPlan(levelRef, drawn, placing || drawing !== null, onMatchStart);
  const picking = placing || drawing !== null || plan.matching;
  const here = rows.filter((row) => row.levelRef === levelRef);
  const selected = here.find((row) => row.ref === selectedRef) ?? null;

  const [zoom, setZoom] = useState(0);
  // Null: on the selected place once zoomed in, else on the whole level.
  const [panned, setPanned] = useState<Point | null>(null);
  const [dragging, setDragging] = useState<{ readonly ref: string; readonly at: Point } | null>(
    null,
  );
  /** Where the active corner is while it is dragged. */
  const [held, setHeld] = useState<WayfindingMapPoint | null>(null);
  // The place last selected by a press on the picture, which is in sight already. Another one,
  // or another level: the picture goes to it.
  const [picked, setPicked] = useState<string | null>(null);
  const [seen, setSeen] = useState({ levelRef, selectedRef });
  if (seen.levelRef !== levelRef || seen.selectedRef !== selectedRef) {
    setSeen({ levelRef, selectedRef });
    // Another level is another place on the ground: where the last one was looked at is not it.
    if (seen.levelRef !== levelRef || selectedRef !== picked) setPanned(null);
  }
  const { size, measure } = useSize();
  const { width } = size;
  const press = useRef<Press | null>(null);
  /** The last press moved the picture, a place or a corner: the click after it is none. */
  const dragged = useRef(false);
  /** The last press was a finger's. */
  const byTouch = useRef(false);
  const svg = useRef<SVGSVGElement | null>(null);
  const setSvg = useCallback(
    (element: SVGSVGElement | null) => {
      svg.current = element;
      return measure(element);
    },
    [measure],
  );

  const scale = ZOOMS[zoom] ?? 1;
  const ratio = size.width / size.height;
  // Room round the level for a mark and its name.
  const across = (Math.max(drawn.wide, drawn.high * ratio) * 1.12) / scale;
  const view = { width: across, height: across / ratio };
  const centre =
    panned ?? (zoom === 0 || selected === null ? drawn.middle : pointOf(selected.position));
  /** Metres in one CSS px. */
  const px = view.width / width;

  const pointAt = (event: MouseEvent<SVGSVGElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: centre.x + ((event.clientX - box.left) / box.width - 0.5) * view.width,
      y: centre.y + ((event.clientY - box.top) / box.height - 0.5) * view.height,
    };
  };

  /** The place a press means: the nearest one, the selected one first where marks overlap. */
  const placeAt = (at: Point): PlaceRow | null => {
    const near = here
      .map((row) => {
        const { x, y } = pointOf(row.position);
        return { row, distance: Math.hypot(x - at.x, y - at.y) / px };
      })
      .filter(({ distance }) => distance <= HIT_PX)
      .sort((a, b) => a.distance - b.distance);
    return near.find(({ row }) => row === selected)?.row ?? near[0]?.row ?? null;
  };

  const handles = drawing === null ? [] : handlesOf(drawing.state);
  /**
   * The corner a press means: the active one first, to a finger also from further off. None while
   * the other one is still to be put, which may be close by.
   */
  const cornerAt = (at: Point, touch: boolean): Handle | null => {
    if (drawing === null || bothPut(drawing.state) === null) return null;
    const near = handles
      .map((handle) => ({
        handle,
        distance: Math.hypot(handle.at.eastM - at.x, -handle.at.northM - at.y) / px,
      }))
      .filter(
        ({ handle, distance }) =>
          distance <= (!touch ? HIT_PX : handle.isActive ? HELD_HIT_PX : CORNER_HIT_PX),
      )
      .sort((a, b) => a.distance - b.distance);
    const [nearest] = near;
    const active = near.find(({ handle }) => handle.isActive);
    // Right on another corner is that one.
    return (
      (nearest && nearest.distance <= HIT_PX / 2 ? nearest : (active ?? nearest))?.handle ?? null
    );
  };

  // Drawing begins with the picture in sight, wherever its button was.
  const isDrawing = drawing !== null;
  useEffect(() => {
    if (isDrawing) svg.current?.scrollIntoView({ block: 'nearest' });
  }, [isDrawing]);

  // A second finger anywhere, or Escape, ends a drag with nothing moved.
  useEffect(() => {
    const cancel = (event: globalThis.PointerEvent | KeyboardEvent) => {
      const current = press.current;
      if (current?.drags !== true) return;
      if ('key' in event ? event.key !== 'Escape' : event.pointerId === current.pointerId) return;
      // Escape ends the drag alone, not the tool as well.
      if ('key' in event) event.stopPropagation();
      press.current = null;
      dragged.current = true;
      setDragging(null);
      setHeld(null);
    };
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('keydown', cancel, true);
    return () => {
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('keydown', cancel, true);
    };
  }, []);

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const place = picking ? null : placeAt(pointAt(event));
    const touch = event.pointerType === 'touch';
    const corner = cornerAt(pointAt(event), touch);
    const drags =
      corner !== null
        ? !locked && (!touch || corner.isActive)
        : place === null
          ? !touch
          : !locked && (!touch || place === selected);
    dragged.current = false;
    byTouch.current = touch;
    press.current = {
      pointerId: event.pointerId,
      place,
      corner,
      drags,
      client: { x: event.clientX, y: event.clientY },
      centre,
      moved: false,
    };
    if (!drags) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    // No text selection starts from a drag.
    event.preventDefault();
  };

  const ours = (event: PointerEvent<SVGSVGElement>): Press | null =>
    press.current?.pointerId === event.pointerId ? press.current : null;

  /** Where the place pressed is now: whole steps from where the map has it drawn. */
  const draggedTo = (current: Press, place: PlaceRow, event: PointerEvent<SVGSVGElement>) => {
    const from = pointOf(place.position);
    return {
      x: from.x + steps((event.clientX - current.client.x) * px),
      y: from.y + steps((event.clientY - current.client.y) * px),
    };
  };

  /** Where the corner pressed is now: moved as far as the pointer, not to it. */
  const heldAt = (current: Press, { at }: Handle, event: PointerEvent<SVGSVGElement>) => ({
    eastM: at.eastM + steps((event.clientX - current.client.x) * px),
    northM: at.northM - steps((event.clientY - current.client.y) * px),
  });

  /** Selects a place pressed on the picture, which stays where it is. */
  const select = (place: PlaceRow, current: Press) => {
    setPicked(place.ref);
    setPanned(current.centre);
    onSelect(place.ref);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = ours(event);
    if (current === null || !current.drags) return;
    const [dx, dy] = [event.clientX - current.client.x, event.clientY - current.client.y];
    if (!current.moved && Math.hypot(dx, dy) < THRESHOLD_PX) return;
    if (!current.moved && current.place !== null) select(current.place, current);
    if (!current.moved && current.corner?.isActive === false)
      drawing?.onChange(current.corner.taken);
    current.moved = true;
    dragged.current = true;
    if (current.corner !== null) {
      setHeld(heldAt(current, current.corner, event));
    } else if (current.place === null) {
      setPanned({ x: current.centre.x - dx * px, y: current.centre.y - dy * px });
    } else {
      setDragging({ ref: current.place.ref, at: draggedTo(current, current.place, event) });
    }
  };

  const end = (event: PointerEvent<SVGSVGElement>, kept: boolean) => {
    const current = ours(event);
    if (current === null) return;
    press.current = null;
    setDragging(null);
    setHeld(null);
    if (!kept) return;
    if (current.corner !== null) {
      // The click after it puts no corner.
      dragged.current = true;
      const { taken } = current.corner;
      if (!current.moved) drawing?.onChange(taken);
      else if (!locked)
        drawing?.onChange(withCorner(taken, taken.active, heldAt(current, current.corner, event)));
      return;
    }
    if (current.place === null) return;
    if (!current.moved) {
      select(current.place, current);
    } else if (!locked) {
      const { x, y } = draggedTo(current, current.place, event);
      onMove(current.place.ref, metres.coordinateOf({ eastM: x, northM: -y }));
    }
  };

  // On the click, not when the pointer is let go: after a tap the browser still sends a mouse press,
  // which would take the focus from the new place's name again.
  const onClick = (event: MouseEvent<SVGSVGElement>) => {
    if (dragged.current) return;
    if (plan.matching) return plan.pick(pointAt(event), px);
    if (locked) return;
    const { x, y } = pointAt(event);
    if (drawing !== null) {
      // The second click of a double click on the button that began it: the picture is under it now.
      if (event.detail > 1) return;
      const { state, onChange } = drawing;
      const at = { eastM: steps(x), northM: -steps(y) };
      if (byTouch.current) onChange({ ...state, spot: at, byFinger: true });
      else onChange(withCorner(state, state.active, at));
      return;
    }
    if (!placing) return;
    onPlace(metres.coordinateOf({ eastM: x, northM: -y }));
  };

  const zoomTo = (next: number) => {
    setZoom(next);
    // In or out about the selected place, or the middle of what is shown.
    let about = selected === null ? centre : null;
    if (drawing !== null) {
      // About the corner that is put next, or where it could go: a finger cannot move the picture.
      const { spot, corners, active } = drawing.state;
      const at = spot ?? corners[active];
      about = isPut(at) ? { x: at.eastM, y: -at.northM } : centre;
    }
    setPanned(next === 0 ? null : about);
  };

  const drawnAt = (row: PlaceRow): Point =>
    dragging?.ref === row.ref ? dragging.at : pointOf(row.position);
  const inView = here.filter((row) => {
    const { x, y } = drawnAt(row);
    return Math.abs(x - centre.x) < view.width / 2 && Math.abs(y - centre.y) < view.height / 2;
  });
  const sides = placeNames(
    (inView.length <= NAMES_UP_TO ? inView : [])
      // The selected one first: it always has its name, and the others keep clear of it.
      .sort((a, b) => Number(b === selected) - Number(a === selected))
      .map((row) => {
        const { x, y } = drawnAt(row);
        const at = {
          x: (x - centre.x + view.width / 2) / px,
          y: (y - centre.y + view.height / 2) / px,
        };
        return { ref: row.ref, name: row.name, at };
      }),
    width,
  );
  const levelName = here[0]?.level ?? levelRef;

  const trial =
    drawing === null || held === null
      ? (drawing?.state ?? null)
      : withCorner(drawing.state, drawing.state.active, held);
  const both = trial === null ? null : bothPut(trial);

  return (
    <div className="tx-places-picture">
      <svg
        ref={setSvg}
        className="tx-places-picture__svg"
        viewBox={[
          centre.x - view.width / 2,
          centre.y - view.height / 2,
          view.width,
          view.height,
        ].join(' ')}
        role="img"
        aria-label={`${levelName}, ${String(here.length)} ${here.length === 1 ? 'place' : 'places'}.${plan.image ? ' A floor plan is shown under the map.' : ''} The list and fields give the details of each place.`}
        data-testid="places-picture"
        data-dragging={dragging === null ? undefined : ''}
        data-placing={picking ? '' : undefined}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => {
          end(event, true);
        }}
        onPointerCancel={(event) => {
          end(event, false);
        }}
        onLostPointerCapture={(event) => {
          end(event, false);
        }}
      >
        {plan.image}
        <path className="tx-places-picture__level" d={drawn.outline} />
        <path className="tx-places-picture__area" d={drawn.areas} />
        {drawn.paths.map(({ audience, d }) => (
          <path key={audience} className="tx-places-picture__path" data-audience={audience} d={d} />
        ))}
        {area !== undefined && (
          <g data-testid="area-outline" pointerEvents="none" fill="none" strokeLinejoin="round">
            <path d={area} stroke="var(--surface)" strokeWidth={7} />
            <path d={area} stroke="var(--focus)" strokeWidth={3} strokeDasharray="10 3" />
          </g>
        )}
        {/* The selected place last, so it is drawn over its neighbours. */}
        {[...here.filter((row) => row !== selected), ...(selected === null ? [] : [selected])].map(
          (row) => {
            const { x, y } = drawnAt(row);
            const side = sides.get(row.ref);
            const isSelected = row === selected;
            return (
              <g
                key={row.ref}
                className={cx(
                  'tx-places-picture__place',
                  isSelected && 'tx-places-picture__place--selected',
                )}
                transform={`translate(${String(x)} ${String(y)}) scale(${String(px)})`}
                data-ref={row.ref}
                data-audience={row.audience}
                data-movable={isSelected && !locked && !picking ? '' : undefined}
              >
                <circle className="tx-places-picture__hit" r={HIT_PX} />
                {changed.has(wayfindingRefKey(row.ref)) && (
                  <circle className="tx-places-picture__changed" r={9} />
                )}
                {isSelected && <circle className="tx-places-picture__ring" r={13} />}
                <circle className="tx-places-picture__mark" r={6} />
                {(side !== undefined || isSelected) && (
                  <text
                    x={(isSelected ? 18 : 12) * (side === 'end' ? -1 : 1)}
                    y={4}
                    textAnchor={side}
                  >
                    {row.name}
                  </text>
                )}
              </g>
            );
          },
        )}
        {trial !== null && (
          <g data-testid="area-trial">
            <path
              className="tx-places-picture__origin"
              pointerEvents="none"
              transform={`scale(${String(px)})`}
              d="M-7,0H7M0,-7V7"
            />
            {both !== null && (
              <path
                className="tx-places-picture__trial"
                pointerEvents="none"
                d={`M${String(both[0].eastM)},${String(-both[0].northM)}H${String(both[1].eastM)}V${String(-both[1].northM)}H${String(both[0].eastM)}Z`}
              />
            )}
            {/* The active one last, so that it is taken first where they lie close. */}
            {handlesOf(trial)
              .toSorted((a, b) => Number(a.isActive) - Number(b.isActive))
              .map(({ at, isActive }, n) => (
                <g
                  // The same element all through a drag, whichever corner it is by then.
                  key={isActive ? 'active' : n}
                  className="tx-places-picture__corner"
                  transform={`translate(${String(at.eastM)} ${String(-at.northM)}) scale(${String(px)})`}
                  data-testid="area-handle"
                  data-active={isActive ? '' : undefined}
                  data-movable={isActive && both !== null && !locked ? '' : undefined}
                >
                  <circle
                    className="tx-places-picture__hit"
                    r={isActive ? HELD_HIT_PX : CORNER_HIT_PX}
                  />
                  <circle className="tx-places-picture__handle" r={isActive ? 9 : 6} />
                </g>
              ))}
            {trial.spot !== null && (
              <path
                className="tx-places-picture__spot"
                pointerEvents="none"
                transform={`translate(${String(trial.spot.eastM)} ${String(-trial.spot.northM)}) scale(${String(px)})`}
                d="M-14,0H-4M4,0H14M0,-14V-4M0,4V14"
                data-testid="area-spot"
              />
            )}
          </g>
        )}
        {plan.marks.map(({ x, y }, index) => (
          <g
            key={index}
            pointerEvents="none"
            fill="none"
            transform={`translate(${String(drawn.middle.x + x)} ${String(drawn.middle.y + y)}) scale(${String(px)})`}
          >
            <circle r={8} stroke="var(--surface)" strokeWidth={5} />
            <circle
              r={8}
              stroke="var(--ink)"
              strokeWidth={2}
              strokeDasharray={index === 1 ? '4 3' : undefined}
            />
          </g>
        ))}
      </svg>
      {drawing?.panel(held)}
      <div className="tx-places-picture__tools">
        <p className={cx('tx-small', !plan.matching && 'tx-muted')} role="status">
          {plan.instruction ??
            'Filled: visitors see it. Hollow: hidden. Dashed ring: changed. Zoom in for more names.'}
        </p>
        <span className="tx-places-picture__zoom">
          <IconButton
            icon={Minus}
            size="sm"
            label="Zoom out"
            aria-disabled={zoom === 0 || undefined}
            onClick={() => {
              if (zoom > 0) zoomTo(zoom - 1);
            }}
          />
          <IconButton
            icon={Plus}
            size="sm"
            label="Zoom in"
            aria-disabled={zoom === ZOOMS.length - 1 || undefined}
            data-testid="places-zoom-in"
            onClick={() => {
              if (zoom < ZOOMS.length - 1) zoomTo(zoom + 1);
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              zoomTo(0);
            }}
          >
            Whole level
          </Button>
        </span>
      </div>
      {plan.controls}
    </div>
  );
}

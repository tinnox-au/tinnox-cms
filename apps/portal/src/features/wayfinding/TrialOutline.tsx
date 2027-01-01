import {
  bothPut,
  canTake,
  handlesOf,
  isPut,
  spokenOf,
  type AreaDrawing,
} from '../../lib/areaDrawing.ts';

/** How near a press must be to a place or a corner to mean it, in CSS px. */
export const HIT_PX = 16;
/** The same of a finger to a corner: 44 px across. The active one may be taken from beside it. */
export const CORNER_HIT_PX = 22;
export const HELD_HIT_PX = 32;

/** The walls that are there: of an outline that is being traced the last one is still to come. */
function wallsOf(trial: AreaDrawing): string | null {
  const both = bothPut(trial);
  if (both !== null) {
    const [one, other] = both;
    return `M${String(one.eastM)},${String(-one.northM)}H${String(other.eastM)}V${String(-other.northM)}H${String(one.eastM)}Z`;
  }
  const put = trial.corners.filter(isPut);
  const traced = trial.shape === 'traced' && put.length > 1;
  if (!traced && (trial.shape !== 'free' || put.length < trial.corners.length)) return null;
  const points = put.map(({ eastM, northM }) => `${String(eastM)},${String(-northM)}`);
  return `M${points.join('L')}${traced ? '' : 'Z'}`;
}

/**
 * The outline that is being drawn, in the metres of the picture: its walls, its corners and where a
 * finger tapped. Of a free outline only the chosen corner and the two beside it have a handle, and
 * the rest a small mark: many handles would cover what is under them.
 */
export function TrialOutline({
  trial,
  px,
  locked,
}: {
  readonly trial: AreaDrawing;
  /** Metres in one CSS px: marks keep their size when the picture zooms. */
  readonly px: number;
  readonly locked: boolean;
}) {
  const walls = wallsOf(trial);
  const handles = handlesOf(trial).map((handle, n) => ({ ...handle, n }));
  const spoken = spokenOf(trial);
  const hasHandle = (n: number) => {
    const gap = Math.abs(n - spoken);
    if (trial.shape === 'traced') return n === 0 || gap === 0;
    return trial.shape === 'rectangle' || gap <= 1 || gap === handles.length - 1;
  };
  const marks = handles.filter(({ n }) => !hasHandle(n));
  return (
    <g data-testid="area-trial">
      <path
        className="tx-places-picture__origin"
        pointerEvents="none"
        transform={`scale(${String(px)})`}
        d="M-7,0H7M0,-7V7"
      />
      {walls !== null && (
        <path className="tx-places-picture__trial" pointerEvents="none" d={walls} />
      )}
      {marks.length > 0 && (
        <path
          className="tx-places-picture__point"
          pointerEvents="none"
          d={marks.map(({ at }) => `M${String(at.eastM)},${String(-at.northM)}h0`).join('')}
          data-testid="area-points"
        />
      )}
      {/* The active one last, so that it is taken first where they lie close. */}
      {handles
        .filter(({ n }) => hasHandle(n))
        .toSorted((a, b) => Number(a.isActive) - Number(b.isActive))
        .map(({ at, isActive }, n) => (
          <g
            // The same element all through a drag, whichever corner it is by then.
            key={isActive ? 'active' : n}
            className="tx-places-picture__corner"
            transform={`translate(${String(at.eastM)} ${String(-at.northM)}) scale(${String(px)})`}
            data-testid="area-handle"
            data-active={isActive ? '' : undefined}
            data-movable={isActive && canTake(trial) && !locked ? '' : undefined}
          >
            <circle className="tx-places-picture__hit" r={isActive ? HELD_HIT_PX : CORNER_HIT_PX} />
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
  );
}

import { WayfindingRoomKindSchema, type WayfindingDrawingEdit } from '@tinnox/contracts';
import {
  WAYFINDING_SAME_M,
  type CheckedWayfindingMap,
  type WayfindingMapPoint,
  type wayfindingMapMetres,
} from '@tinnox/domain';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  bothPut,
  canFinish,
  CORNER_NAMES,
  cornerAfter,
  fieldOf,
  finished,
  handlesOf,
  isPut,
  nearbyOf,
  newDrawing,
  oneBack,
  outlineOf,
  putNext,
  singleCorners,
  spokenOf,
  tracing,
  wallsBeside,
  withCorner,
  withoutCorner,
  withUnread,
  type AreaDrawing,
  type Corner,
} from '../../lib/areaDrawing.ts';
import { formatStepperValue, parseStepperValue } from '../../lib/stepper.ts';
import { outlineChecker } from '../../lib/wayfindingDrawing.ts';
import {
  AREA_KIND_LABELS,
  checkOutline,
  newRoomEdit,
  withOutline,
  type OpenedVersion,
  type OutlineCheck,
} from '../../lib/wayfindingPlaces.ts';
import {
  Banner,
  Button,
  Field,
  FieldGroup,
  Segmented,
  Select,
  Stepper,
  type SegmentedOption,
} from '../../ui/index.ts';
import { CornerList } from './CornerList.tsx';

type Edits = readonly WayfindingDrawingEdit[];

/** An arrow key moves a corner by this much, and a button of its field by five times that. */
const STEP_M = 0.1;
/** Further than any level is wide: what is wrong with an outline is said below, not here. */
const FURTHEST_M = 20_000;
/** The pause that ends typing, as before the check of the draft. */
const JUDGE_AFTER_MS = 300;
/** A number being typed: a sign, digits, a point. */
const HALF_TYPED = /^-?\d*\.?$/;

const AXES = [
  { axis: 'eastM', label: 'East (m)', way: 'east' },
  { axis: 'northM', label: 'North (m)', way: 'north' },
] as const;

const metresOf = (value: number) => value.toFixed(1);
const said = ({ eastM, northM }: WayfindingMapPoint) =>
  `East ${metresOf(eastM)} m, North ${metresOf(northM)} m`;

const SHAPES: readonly SegmentedOption<'rectangle' | 'traced'>[] = [
  { value: 'rectangle', label: 'Rectangle' },
  { value: 'traced', label: 'Free outline' },
];

/** What to do next, in a sentence. */
function nextStep(drawing: AreaDrawing): string {
  const { shape, active, corners } = drawing;
  if (drawing.spot !== null) {
    return `You tapped at ${said(drawing.spot)}. Press “Put corner here”, or tap again.`;
  }
  // With the corner first: a screen reader hears that one came or went.
  if (shape === 'free')
    return `Corner ${String(active + 1)} of ${String(corners.length)}. Drag a corner, click where the chosen one goes instead, or type its numbers.`;
  if (shape === 'rectangle') {
    return bothPut(drawing) !== null
      ? 'Drag a corner, click where it goes instead, or type its numbers.'
      : active === 0
        ? 'Click on the picture where one corner is. With a finger, tap there, then press “Put corner here”. Or type both corners.'
        : 'Now the opposite corner.';
  }
  if (canFinish(drawing))
    return 'Go on with the next corner. After the last one press “Finish”, or click on the first corner.';
  return corners.length > 1 || isPut(corners[0])
    ? 'Now the next corner, going round the room.'
    : 'Click on the picture where the first corner is. With a finger, tap there, then press “Put corner here”. Or type it, then press “Add corner”.';
}

/** What was found of the outline that is drawn now. */
interface Judged extends OutlineCheck {
  readonly of: Edits;
  /** What it changes for others, or null: that could not be worked out. */
  readonly notes: readonly string[] | null;
}

/**
 * The panel of the tool that draws a room or draws it again (docs/wayfinding-map-drawing-design.md,
 * "Rooms and shops"): both corners in metres, what is wrong with the outline and what it changes,
 * before the draft takes it. Of a free outline every corner, one at a time. The picture above it puts
 * the same corners by a click or a drag.
 *
 * "Put corner here" is the first thing under the picture and stays where it is: a second tap on it
 * is on the button itself, which then does nothing. "Finish" stands beside it, so that a second tap
 * on that one, which has gone, is on no button, and never on "Apply".
 */
export function OutlinePanel({
  drawing,
  held,
  name,
  opened,
  edits,
  areas,
  metres,
  locked,
  onChange,
  onApply,
  onCancel,
}: {
  readonly drawing: AreaDrawing;
  /** Where the active corner is while it is dragged. */
  readonly held: WayfindingMapPoint | null;
  /** What the room is called, or null for one that is being added. */
  readonly name: string | null;
  readonly opened: OpenedVersion;
  readonly edits: Edits;
  readonly areas: CheckedWayfindingMap['map']['areas'];
  readonly metres: ReturnType<typeof wayfindingMapMetres>;
  readonly locked: boolean;
  readonly onChange: (drawing: AreaDrawing) => void;
  /** The draft with this outline in it. */
  readonly onApply: (next: Edits) => void;
  readonly onCancel: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const { checked } = opened.check;
  const { ref, level, kind, isNew, shape, corners, active, spot, past, takes } = drawing;

  useEffect(() => {
    // The picture stays where it is: that is where the corners go.
    panel.current?.focus({ preventScroll: true });
  }, []);

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    // The picture is around the panel, with the buttons that zoom it.
    const picture = panel.current?.closest('.tx-places-picture');
    const ours = target === document.body || picture?.contains(target as Node) === true;
    if (event.key !== 'Escape' || !ours) return;
    // A window with a question closes alone.
    if (document.querySelector('dialog[open]') === null) onCancel();
  });
  useEffect(() => {
    // Also with the focus nowhere, as after a click on the picture.
    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('keydown', onEscape);
    };
  }, []);

  const next = useMemo(() => {
    const outline = outlineOf({ shape, corners }, metres);
    if (outline === null) return null;
    return isNew
      ? [...edits, newRoomEdit(ref, level, kind, outline)]
      : withOutline(checked, edits, ref, outline);
  }, [checked, edits, metres, ref, level, kind, isNew, shape, corners]);

  const [judged, setJudged] = useState<Judged | null>(null);
  const [checker] = useState(outlineChecker);
  useEffect(
    () => () => {
      checker.stop();
    },
    [checker],
  );
  useEffect(() => {
    if (next === null) return undefined;
    let current = true;
    const timer = window.setTimeout(() => {
      const found = checkOutline(checked, next, ref);
      if (found.refusals.length > 0) {
        setJudged({ ...found, of: next, notes: [] });
        return;
      }
      const tell = (notes: readonly string[] | null) => {
        if (current) setJudged({ ...found, of: next, notes });
      };
      checker.check({ opened, edits, next, ref, tell });
    }, JUDGE_AFTER_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [checker, checked, opened, edits, next, ref]);
  /** Of the outline as it is now, never of the one before. */
  const now = judged?.of === next ? judged : null;

  // A number that is typed, as it is typed, while the corner has not moved since.
  const [typing, setTyping] = useState<{
    readonly key: string;
    readonly text: string;
    readonly at: number | null;
  } | null>(null);
  const keyOf = (n: number, axis: string) => `${String(takes)}:${String(n)}:${axis}`;
  const typed = (key: string, value: number | null) =>
    typing?.key === key && typing.at === value ? typing.text : null;
  const shown = held === null ? drawing : withCorner(drawing, active, held);
  const unread = shown.unread.size > 0;
  const both = bothPut(shown);
  const corner = shown.corners[spokenOf(shown)];
  const nearby = useMemo(
    () => nearbyOf(drawing, checked.map, areas, metres),
    [drawing, checked, areas, metres],
  );
  const offers = (['corner', 'wall'] as const).flatMap((what) => {
    const found = nearby[what];
    return found === null || found.awayM <= WAYFINDING_SAME_M ? [] : [{ what, ...found }];
  });
  const named = handlesOf(drawing).find(({ isActive }) => isActive)?.name ?? 'North-east';
  /** Another way to go on: half a number that was typed goes with the corner it was of. */
  const go = (to: AreaDrawing) => {
    setTyping(null);
    onChange(to);
  };
  /** The same by a button that goes with it. */
  const goOn = (to: AreaDrawing) => {
    if (locked) return;
    go(to);
    panel.current?.focus({ preventScroll: true });
  };

  const group = (n: number, legend: string, slot: 0 | 1) => (
    <FieldGroup key={slot} legend={legend}>
      <div className="tx-places__pair">
        {AXES.map(({ axis, label, way }) => {
          const key = keyOf(n, axis);
          const value = shown.corners[n]?.[axis] ?? null;
          const text =
            shown.unread.get(fieldOf(n, axis)) ??
            typed(key, value) ??
            (value === null ? '' : formatStepperValue(value, 0.01));
          const wrong =
            text.trim() !== '' && parseStepperValue(text) === null && !HALF_TYPED.test(text.trim());
          return (
            <Field
              key={axis}
              label={label}
              error={wrong ? 'Type a number of metres, like 2.5 or -2.5.' : undefined}
            >
              {(control) => (
                <Stepper
                  {...control}
                  // The number keys of an iPhone have no minus.
                  inputMode="text"
                  value={text}
                  // A step from an empty field starts at 0, not at the far end.
                  min={parseStepperValue(text) === null ? 0 : -FURTHEST_M}
                  max={FURTHEST_M}
                  step={STEP_M}
                  buttonSteps={5}
                  stepLabel={`metres ${way}, ${legend.toLowerCase()}`}
                  disabled={locked}
                  data-testid={`area-${way}-${String(slot)}`}
                  onChange={(to) => {
                    const number = to.trim() === '' ? null : parseStepperValue(to);
                    if (number === null && to.trim() !== '') {
                      onChange(withUnread(drawing, n, axis, to, key));
                      return;
                    }
                    setTyping({ key, text: to, at: number });
                    onChange(withCorner(drawing, n, { [axis]: number }, key));
                  }}
                  onBlur={() => {
                    // What cannot be read stays with the drawing, and "Apply" waits for it.
                    setTyping(null);
                  }}
                />
              )}
            </Field>
          );
        })}
      </div>
    </FieldGroup>
  );
  const walls = wallsBeside(shown).map(
    ({ to, metres: long }) => `${long.toFixed(2)} m to corner ${String(to)}`,
  );
  const count = `${String(corners.length)} corners`;

  return (
    <div
      ref={panel}
      className="tx-places-adding"
      role="group"
      aria-label={name === null ? 'A new room' : `The outline of ${name}`}
      tabIndex={-1}
      data-testid="area-drawing"
    >
      <div className="tx-places-adding__actions">
        {drawing.byFinger && (
          <Button
            aria-disabled={locked || spot === null || undefined}
            onClick={() => {
              if (spot !== null) onChange(putNext(drawing, spot));
            }}
            data-testid="area-put"
          >
            Put corner here
          </Button>
        )}
        <Button
          variant="ghost"
          aria-disabled={locked || past.length === 0 || undefined}
          onClick={() => {
            go(oneBack(drawing));
          }}
          data-testid="area-back"
        >
          Back one point
        </Button>
        {shape === 'traced' && (
          <Button
            aria-disabled={locked || !canFinish(drawing) || undefined}
            onClick={() => {
              if (canFinish(drawing)) goOn(finished(drawing));
            }}
            data-testid="area-finish"
          >
            Finish
          </Button>
        )}
      </div>
      <p data-testid="area-size">
        {isPut(corner) ? `${said(corner)}. ` : ''}
        {both !== null && (
          <strong>
            {metresOf(Math.abs(both[0].eastM - both[1].eastM))} m wide,{' '}
            {metresOf(Math.abs(both[0].northM - both[1].northM))} m deep
          </strong>
        )}
        {walls.length > 0 && `${walls.length === 1 ? 'Wall' : 'Walls'}: ${walls.join(', ')}. `}
        {shape === 'free' && <strong>{count}</strong>}
      </p>
      <p role="status">{nextStep(shown)}</p>
      {isNew && (
        // It stays once a corner is begun: the number fields below would move under a finger.
        <FieldGroup legend="Shape">
          <Segmented
            label="Shape"
            options={SHAPES}
            value={shape === 'rectangle' ? 'rectangle' : 'traced'}
            disabled={locked || past.length > 0}
            testId="area-shape"
            onChange={(to) => {
              const { corners: none } = newDrawing(level);
              go(
                to === 'traced'
                  ? tracing(drawing)
                  : { ...drawing, shape: 'rectangle', corners: none, active: 0 },
              );
            }}
          />
        </FieldGroup>
      )}
      {isNew && (
        <Field label="Kind">
          {(control) => (
            <Select
              {...control}
              width="md"
              value={kind}
              disabled={locked}
              data-testid="area-kind"
              onChange={(event) => {
                onChange({
                  ...drawing,
                  kind: WayfindingRoomKindSchema.parse(event.target.value),
                });
              }}
            >
              {WayfindingRoomKindSchema.options.map((one) => (
                <option key={one} value={one}>
                  {AREA_KIND_LABELS[one]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {shape === 'rectangle' && isNew && (
        <>
          {group(0, 'First corner', 0)}
          {group(1, 'Opposite corner', 1)}
        </>
      )}
      {shape === 'rectangle' && !isNew && (
        <>
          <Field
            label="Corner to move"
            hint={isPut(corners[0]) ? `The one opposite stays at ${said(corners[0])}.` : undefined}
          >
            {(control) => (
              <Select
                {...control}
                width="md"
                value={named}
                disabled={locked}
                data-testid="area-corner"
                onChange={(event) => {
                  const to = handlesOf(drawing).find((one) => one.name === event.target.value);
                  if (to !== undefined) onChange(to.taken);
                }}
              >
                {CORNER_NAMES.map((one) => (
                  <option key={one}>{one}</option>
                ))}
              </Select>
            )}
          </Field>
          {group(1, `${named} corner`, 1)}
        </>
      )}
      {shape === 'traced' && (
        <>
          {group(active, `Corner ${String(active + 1)}`, 1)}
          <div>
            <Button
              size="sm"
              aria-disabled={locked || unread || !isPut(corners[active]) || undefined}
              onClick={() => {
                if (locked || unread || !isPut(corners[active])) return;
                go(withCorner(drawing, active, {}));
                // For the next one, in the same two fields.
                panel.current?.querySelector<HTMLElement>('.tx-stepper input')?.focus();
              }}
              data-testid="area-add-corner"
            >
              Add corner
            </Button>
          </div>
        </>
      )}
      {shape === 'free' && (
        <>
          {group(active, `Corner ${String(active + 1)} of ${String(corners.length)}`, 1)}
          <div className="tx-places-adding__actions">
            <Button
              size="sm"
              aria-disabled={locked || undefined}
              onClick={({ detail }) => {
                // A double tap is one tap: two corners would come, or go.
                if (!locked && detail < 2) go(cornerAfter(drawing));
              }}
              data-testid="area-corner-after"
            >
              Add a corner after this one
            </Button>
            <Button
              size="sm"
              aria-disabled={locked || corners.length <= 3 || undefined}
              onClick={({ detail }) => {
                if (!locked && detail < 2) go(withoutCorner(drawing));
              }}
              data-testid="area-corner-remove"
            >
              Remove this corner
            </Button>
          </div>
          <CornerList
            corners={shown.corners}
            active={active}
            said={(one: Corner) => (isPut(one) ? said(one) : 'Its numbers are being typed')}
            onTake={(n) => {
              const to = handlesOf(drawing)[n];
              if (!locked && to !== undefined) go(to.taken);
            }}
          />
        </>
      )}
      {both !== null && shape === 'rectangle' && (
        <div>
          <Button
            size="sm"
            aria-disabled={locked || unread || undefined}
            onClick={() => {
              goOn(singleCorners(drawing));
            }}
            data-testid="area-single"
          >
            Change single corners
          </Button>
        </div>
      )}
      <p className="tx-small tx-muted">
        Metres from the centre of the map, which is the small cross on the picture. A minus sign
        means west or south.
      </p>
      {offers.length > 0 && (
        <div className="tx-places-adding__actions">
          {offers.map(({ what, at, of, awayM }) => (
            <Button
              key={what}
              size="sm"
              aria-disabled={locked || undefined}
              onClick={({ detail }) => {
                // The second click of a double click may be on another offer.
                if (detail < 2) goOn(withCorner(drawing, spokenOf(drawing), at));
              }}
              data-testid={what === 'corner' ? 'area-nearby' : 'area-nearby-wall'}
            >
              {`${what === 'corner' ? 'Use the corner of' : 'Put it on the wall of'} ${of}, ${awayM.toFixed(2)} m away`}
            </Button>
          ))}
        </div>
      )}
      <div className="tx-places__fields" role="status" data-testid="area-found">
        {next !== null && now === null && <p>Working out what this changes…</p>}
        {now !== null && now.refusals.length > 0 && (
          <Banner tone="danger" title="This outline cannot be used">
            <ul className="tx-places-notes">
              {now.refusals.map((message, at) => (
                <li key={at}>{message}</li>
              ))}
            </ul>
          </Banner>
        )}
        {now?.notes === null && (
          <Banner tone="warn" title="Could not work out what this changes">
            <p>
              You can apply it all the same. Then look yourself at which place a tap opens here, and
              where the names stand.
            </p>
          </Banner>
        )}
        {now !== null && now.notes !== null && now.notes.length > 0 && (
          <ul className="tx-places-notes" data-testid="area-notes">
            {now.notes.map((note, at) => (
              <li key={at}>{note}</li>
            ))}
          </ul>
        )}
      </div>
      {now !== null && (
        <p className="tx-small tx-muted" data-testid="area-left">
          {`With it the map can hold ${Math.max(0, now.left.features).toLocaleString('en-AU')} more places, rooms and walks, and ${Math.max(0, now.left.coordinates).toLocaleString('en-AU')} more corners and points.`}
        </p>
      )}
      {isNew && (
        <p className="tx-small tx-muted">
          A new room is hidden and has no name. Showing a place in it does not show the room until
          this draft is saved. After that it does, and you are asked about the room by name.
        </p>
      )}
      <p className="tx-small tx-muted">
        You can save once you apply or cancel this. Until you apply it, it is not in the draft: you
        are asked before you leave this page or open another version with it.
      </p>
      <div className="tx-places-adding__actions">
        <Button
          variant="primary"
          aria-disabled={locked || unread || now === null || now.refusals.length > 0 || undefined}
          onClick={() => {
            if (now !== null) onApply(now.of);
          }}
          data-testid="area-apply"
        >
          Apply
        </Button>
        <Button variant="ghost" onClick={onCancel} data-testid="area-cancel">
          Cancel
        </Button>
      </div>
    </div>
  );
}

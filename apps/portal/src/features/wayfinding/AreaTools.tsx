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
  CORNER_NAMES,
  cornerNearby,
  handlesOf,
  isPut,
  oneBack,
  outlineOf,
  withCorner,
  type AreaDrawing,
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
import { Banner, Button, Field, FieldGroup, Select, Stepper } from '../../ui/index.ts';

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

/** What was found of the outline that is drawn now. */
interface Judged extends OutlineCheck {
  readonly of: Edits;
  /** What it changes for others, or null: that could not be worked out. */
  readonly notes: readonly string[] | null;
}

/**
 * The panel of the tool that draws a room or draws it again (docs/wayfinding-map-drawing-design.md,
 * "Rooms and shops"): both corners in metres, what is wrong with the outline and what it changes,
 * before the draft takes it. The picture above it puts the same corners by a click or a drag.
 *
 * "Put corner here" is the first thing under the picture and stays where it is: a second tap on it
 * is on the button itself, which then does nothing, and never on "Apply".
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
  const { ref, level, kind, isNew, corners, active, spot, past } = drawing;

  useEffect(() => {
    // The picture stays where it is: that is where the corners go.
    panel.current?.focus({ preventScroll: true });
  }, []);

  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    const ours = target === document.body || panel.current?.contains(target as Node) === true;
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
    const outline = outlineOf({ corners }, metres);
    if (outline === null) return null;
    return isNew
      ? [...edits, newRoomEdit(ref, level, kind, outline)]
      : withOutline(checked, edits, ref, outline);
  }, [checked, edits, metres, ref, level, kind, isNew, corners]);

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
  const typed = (key: string, value: number | null) =>
    typing?.key === key && typing.at === value ? typing.text : null;
  const shown = held === null ? drawing : withCorner(drawing, active, held);
  /** A field shows what cannot be read as a number. */
  const unread = ([0, 1] as const).some((n) =>
    AXES.some(({ axis }) => {
      const text = typed(`${String(n)}:${axis}`, shown.corners[n][axis]) ?? '';
      return text.trim() !== '' && parseStepperValue(text) === null;
    }),
  );
  const both = bothPut(shown);
  const corner = shown.corners[active];
  const nearby = useMemo(
    () => cornerNearby(drawing, checked.map, areas, metres),
    [drawing, checked, areas, metres],
  );
  const atCorner = isPut(corners[active]) ? nearby : null;
  const named = handlesOf(drawing).find(({ isActive }) => isActive)?.name ?? 'North-east';

  const group = (n: 0 | 1, legend: string) => (
    <FieldGroup key={n} legend={legend}>
      <div className="tx-places__pair">
        {AXES.map(({ axis, label, way }) => {
          const key = `${String(n)}:${axis}`;
          const value = shown.corners[n][axis];
          const text = typed(key, value) ?? (value === null ? '' : formatStepperValue(value, 0.01));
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
                  data-testid={`area-${way}-${String(n)}`}
                  onChange={(to) => {
                    const number = to.trim() === '' ? null : parseStepperValue(to);
                    if (number === null && to.trim() !== '') {
                      setTyping({ key, text: to, at: value });
                      return;
                    }
                    setTyping({ key, text: to, at: number });
                    onChange(withCorner(drawing, n, { [axis]: number }, key));
                  }}
                  onBlur={() => {
                    // What cannot be read stays, and "Apply" waits for it.
                    if (!unread) setTyping(null);
                  }}
                />
              )}
            </Field>
          );
        })}
      </div>
    </FieldGroup>
  );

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
              if (spot !== null) onChange(withCorner(drawing, active, spot));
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
            setTyping(null);
            onChange(oneBack(drawing));
          }}
          data-testid="area-back"
        >
          Back one point
        </Button>
      </div>
      <p data-testid="area-size">
        {isPut(corner) ? `${said(corner)}. ` : ''}
        {both !== null && (
          <strong>
            {metresOf(Math.abs(both[0].eastM - both[1].eastM))} m wide,{' '}
            {metresOf(Math.abs(both[0].northM - both[1].northM))} m deep
          </strong>
        )}
      </p>
      <p role="status">
        {spot !== null
          ? `You tapped at ${said(spot)}. Press “Put corner here”, or tap again.`
          : both !== null
            ? 'Drag a corner, click where it goes instead, or type its numbers.'
            : active === 0
              ? 'Click on the picture where one corner is. With a finger, tap there, then press “Put corner here”. Or type both corners.'
              : 'Now the opposite corner.'}
      </p>
      {isNew ? (
        <>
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
          {group(0, 'First corner')}
          {group(1, 'Opposite corner')}
        </>
      ) : (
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
          {group(1, `${named} corner`)}
        </>
      )}
      <p className="tx-small tx-muted">
        Metres from the centre of the map, which is the small cross on the picture. A minus sign
        means west or south.
      </p>
      {atCorner !== null && atCorner.awayM > WAYFINDING_SAME_M && (
        <div>
          <Button
            size="sm"
            aria-disabled={locked || undefined}
            onClick={() => {
              onChange(withCorner(drawing, active, atCorner.at));
              // The button goes with its corner.
              panel.current?.focus({ preventScroll: true });
            }}
            data-testid="area-nearby"
          >
            {`Use the corner of ${atCorner.of}, ${atCorner.awayM.toFixed(2)} m away`}
          </Button>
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
        You can save once you apply or cancel this. Until you apply it, it is not in the draft: it
        is lost when you leave this page or open another version.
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

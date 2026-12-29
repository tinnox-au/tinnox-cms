import {
  isWayfindingEmergencyKind,
  WAYFINDING_NEW_PLACE_KINDS,
  WAYFINDING_V2_CATEGORIES,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_V2_PLACE_KINDS,
  type WayfindingAudience,
  type WayfindingCoordinate,
  type WayfindingPlaceAdd,
  type WayfindingPlaceEdit,
  type WayfindingPlaceThing,
} from '@tinnox/contracts';
import {
  WAYFINDING_EMERGENCY_REMOVE_REFUSAL,
  wayfindingMapMetres,
  type CheckedWayfindingMap,
} from '@tinnox/domain';
import { useId, useState, type Ref } from 'react';
import { parseStepperValue } from '../../lib/stepper.ts';
import { CATEGORY_LABELS } from '../../lib/wayfindingApps.ts';
import { AUDIENCE_LABELS, PLACE_KIND_LABELS, type PlaceRow } from '../../lib/wayfindingPlaces.ts';
import { Trash } from '../../ui/icons.ts';
import {
  Button,
  Field,
  FieldGroup,
  Segmented,
  Select,
  Stepper,
  TextInput,
} from '../../ui/index.ts';
import './places.css';

/** One press of a position's button, in metres. */
const STEP_M = 0.5;
/** Further than any level is wide: the checker says where a place may be, not the button. */
const FURTHEST_M = 20_000;
/** A number being typed: nothing yet, a sign, digits, a point. */
const HALF_TYPED = /^-?\d*\.?$/;

const AUDIENCES: readonly { readonly value: WayfindingAudience; readonly label: string }[] = [
  { value: 'public', label: AUDIENCE_LABELS.public },
  { value: 'hidden', label: AUDIENCE_LABELS.hidden },
];

export interface PlaceFieldsProps {
  readonly map: CheckedWayfindingMap['map'];
  /** The place as the version opened has it, or where a new one was put down: moves count from it. */
  readonly saved: PlaceRow;
  /** The place as the draft leaves it. */
  readonly row: PlaceRow;
  /** Only a member who can edit sees the removal action. */
  readonly canEdit?: boolean;
  readonly locked: boolean;
  /** What the checker says against the draft's value of each thing of this place. */
  readonly errors: ReadonlyMap<WayfindingPlaceThing, string>;
  /** The edit that adds the place, when no version holds it yet. */
  readonly add: WayfindingPlaceAdd | null;
  readonly nameRef?: Ref<HTMLInputElement>;
  readonly onEdit: (edit: WayfindingPlaceEdit) => void;
}

/**
 * The fields of one place. Every change goes to the draft as it is typed. The position is said in
 * metres from where the version opened has the place, which a person can measure, and typed or
 * stepped here it is the keyboard form of dragging the place on the picture. Mounted afresh for
 * each place (`key`).
 */
export function PlaceFields({
  map,
  saved,
  row,
  canEdit,
  locked,
  errors,
  add,
  nameRef,
  onEdit,
}: PlaceFieldsProps) {
  const kinds: typeof WAYFINDING_V2_PLACE_KINDS | typeof WAYFINDING_NEW_PLACE_KINDS =
    add === null ? WAYFINDING_V2_PLACE_KINDS : WAYFINDING_NEW_PLACE_KINDS;
  const { ref } = saved;
  const removeHint = useId();
  const metres = wayfindingMapMetres(map);
  const [from, now] = [metres.pointOf(saved.position), metres.pointOf(row.position)];
  const offset = { east: now.eastM - from.eastM, north: now.northM - from.northM };
  /** A number as it is typed, until focus leaves it: "-", "1." */
  const [typing, setTyping] = useState<{ axis: 'east' | 'north'; text: string } | null>(null);

  const moveTo = (axis: 'east' | 'north', text: string) => {
    setTyping({ axis, text });
    const value = parseStepperValue(text);
    if (value === null) return;
    const to = { ...offset, [axis]: value };
    const position: WayfindingCoordinate = metres.coordinateOf({
      eastM: from.eastM + to.east,
      northM: from.northM + to.north,
    });
    onEdit({ edit: 'position', ref, to: position });
  };
  /** The text of an axis: as typed while the draft agrees with it, else where the place now is. */
  const textOf = (axis: 'east' | 'north'): string => {
    const value = offset[axis];
    if (typing?.axis === axis) {
      const typed = parseStepperValue(typing.text);
      if (typed === null || Math.abs(typed - value) < 0.05) return typing.text;
    }
    // Never "-0".
    return String(Number(value.toFixed(1)) + 0);
  };

  return (
    <div className="tx-places__fields" data-testid="place-fields">
      <Field label="Name" required error={errors.get('name')}>
        {(control) => (
          <TextInput
            {...control}
            ref={nameRef}
            value={row.name}
            maxLength={WAYFINDING_V2_LIMITS.maxNameLength}
            autoComplete="off"
            readOnly={locked}
            data-testid="place-name"
            onChange={(event) => {
              onEdit({ edit: 'name', ref, to: event.target.value });
            }}
          />
        )}
      </Field>
      <div className="tx-places__pair">
        <Field
          label="Kind"
          hint={
            add === null
              ? undefined
              : 'A defibrillator, a first aid room or an assembly point cannot be added here: in the wrong spot, one could cost a life. They come with the map file.'
          }
          error={errors.get('kind')}
        >
          {(control) => (
            <Select
              {...control}
              value={row.kind}
              disabled={locked}
              data-testid="place-kind"
              onChange={(event) => {
                const kind = kinds.find((one) => one === event.target.value);
                if (kind !== undefined) onEdit({ edit: 'kind', ref, to: kind });
              }}
            >
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {PLACE_KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Code" optional error={errors.get('code')}>
          {(control) => (
            <TextInput
              {...control}
              width="sm"
              value={row.code ?? ''}
              maxLength={WAYFINDING_V2_LIMITS.maxCodeLength}
              autoComplete="off"
              spellCheck={false}
              readOnly={locked}
              data-testid="place-code"
              onChange={(event) => {
                onEdit({ edit: 'code', ref, to: event.target.value || null });
              }}
            />
          )}
        </Field>
      </div>
      {add !== null && (
        <Field
          label="Category"
          optional
          hint="What the place is listed under in the directory on a screen."
          error={errors.get('category')}
        >
          {(control) => (
            <Select
              {...control}
              width="md"
              value={add.to.category ?? ''}
              disabled={locked}
              data-testid="place-category"
              onChange={(event) => {
                const { value } = event.target;
                const category = WAYFINDING_V2_CATEGORIES.find((one) => one === value) ?? null;
                onEdit({ ...add, to: { ...add.to, category } });
              }}
            >
              <option value="">None</option>
              {WAYFINDING_V2_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <Field
        label="Opening hours"
        optional
        hint="One line, for example “Mon to Fri 9 am to 5 pm”. Kept with the map: visitors do not see opening hours yet."
        error={errors.get('hours')}
      >
        {(control) => (
          <TextInput
            {...control}
            value={row.hours ?? ''}
            maxLength={WAYFINDING_V2_LIMITS.maxHoursLength}
            autoComplete="off"
            readOnly={locked}
            data-testid="place-hours"
            onChange={(event) => {
              onEdit({ edit: 'hours', ref, to: event.target.value || null });
            }}
          />
        )}
      </Field>
      <FieldGroup
        legend="Who sees it"
        hint={
          add === null
            ? 'Visitors do not get a hidden place: not in the list, the search or a route. Its room on the map is hidden with it, unless another public place is in the room. “Before you save” names the room.'
            : 'A new place starts hidden. Choose Visitors to show it, once this version is published, to everyone who opens the map.'
        }
        error={errors.get('audience')}
      >
        <Segmented
          label="Who sees it"
          options={AUDIENCES}
          value={row.audience}
          disabled={locked}
          onChange={(to) => {
            onEdit({ edit: 'audience', ref, to });
          }}
        />
      </FieldGroup>
      <FieldGroup
        legend="Position"
        hint={`Metres from where ${add === null ? 'this version has it' : 'you put it down'}. A minus sign means west or south. You can also drag the place on the picture.`}
        error={errors.get('position')}
      >
        <div className="tx-places__pair">
          {(['east', 'north'] as const).map((axis) => {
            const text = textOf(axis);
            // "2,5" or "2 m" moves nothing, and is put back when focus leaves: said meanwhile.
            const unread =
              typing?.axis === axis &&
              parseStepperValue(typing.text) === null &&
              !HALF_TYPED.test(typing.text.trim());
            return (
              <Field
                key={axis}
                label={axis === 'east' ? 'East (m)' : 'North (m)'}
                error={unread ? 'Type a number of metres, like 2.5 or -2.5.' : undefined}
              >
                {(control) => (
                  <Stepper
                    {...control}
                    value={text}
                    // A step from an empty or half-typed number starts at 0, not at the far end.
                    min={parseStepperValue(text) === null ? 0 : -FURTHEST_M}
                    max={FURTHEST_M}
                    step={STEP_M}
                    stepLabel={`metres ${axis}`}
                    disabled={locked}
                    data-testid={`place-${axis}`}
                    onChange={(next) => {
                      moveTo(axis, next);
                    }}
                    onBlur={() => {
                      setTyping(null);
                    }}
                  />
                )}
              </Field>
            );
          })}
        </div>
      </FieldGroup>
      {canEdit && (
        <div className="tx-cluster tx-places__remove">
          {isWayfindingEmergencyKind(saved.kind) ? (
            <p className="tx-small tx-muted">{WAYFINDING_EMERGENCY_REMOVE_REFUSAL}</p>
          ) : (
            <>
              <Button
                variant="danger"
                icon={Trash}
                aria-describedby={removeHint}
                aria-disabled={locked || undefined}
                onClick={() => {
                  onEdit({ edit: 'remove', ref });
                }}
              >
                Remove this place
              </Button>
              <p id={removeHint} className="tx-small tx-muted">
                To close it for a while, hide it instead: shared addresses and printed codes to it
                work again when you show it.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

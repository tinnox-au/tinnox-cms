import { ABSOLUTE, type PlaylistSummaryDto } from '@tinnox/contracts';
import { useState, type ReactNode } from 'react';
import { guidanceText, LAYOUT_BAND_HINT, LAYOUT_EMPTY_PLAYLIST } from '../../lib/guidance.ts';
import type { Side } from '../../lib/layoutGeometry.ts';
import {
  edgeFromPixels,
  edgeInPixels,
  edgeMessage,
  OVERLAPS,
  sidePixels,
  ZONE_SIDES,
  zoneTitle,
  type EdgePixels,
  type LayoutZoneDraft,
  type LayoutZoneErrors,
} from '../../lib/layouts.ts';
import { TriangleExclamationPoint } from '../../ui/icons.ts';
import { cx, Field, Icon, TextInput, Truncate } from '../../ui/index.ts';
import { PlaylistSelect } from '../shared/index.ts';
import { StepperField, type StepperFieldProps } from './StepperField.tsx';
import './layouts.css';

const SIDE_LABELS: Readonly<Record<Side, string>> = {
  left: 'Left',
  right: 'Right',
  top: 'Top',
  bottom: 'Bottom',
};

export interface LayoutZoneFieldsProps {
  /** Position in the layout, from 0; 0 is the main zone. */
  readonly index: number;
  /** "Main zone", "Band", "Zone 3" (`zoneLabel`). */
  readonly label: string;
  /** True for the band of the preset, which gets the hint about text apps. */
  readonly band: boolean;
  readonly zone: LayoutZoneDraft;
  readonly errors: LayoutZoneErrors | undefined;
  /** What the edge fields count in. */
  readonly pixels: EdgePixels;
  /** The zone's size on the chosen shape, in words (`zoneSizeLine`). */
  readonly sizeLine: string;
  /** The zone it overlaps, in words (`zoneOverlapLine`); null for none. */
  readonly overlap: string | null;
  /** Under 16 px on the chosen shape, and not only on the way to a typed value (`useAfterTyping`). */
  readonly tooSmall: boolean;
  readonly playlists: readonly PlaylistSummaryDto[];
  readonly knownNames: ReadonlyMap<string, string>;
  /** A save is running, or the role cannot change the layout: nothing can be changed. */
  readonly disabled: boolean;
  /** The role cannot change the layout: the band's hint states the fact only (SCR-18). */
  readonly readOnly: boolean;
  readonly onName: (name: string) => void;
  readonly onPlaylist: (playlistId: string) => void;
  /** `settled`: no blur will end the visit (`StepperField`). */
  readonly onEdge: (side: Side, text: string, settled: boolean) => void;
  /** Focus left the name or an edge field. */
  readonly onLeave: () => void;
  /** The zone's actions menu; none when read-only. */
  readonly actions: ReactNode;
  /** The zone is selected on the preview: the fieldset says so after its legend. */
  readonly selected: boolean;
  /** Focus came into the fieldset; none when read-only, where nothing is selected. */
  readonly onSelect: (() => void) | undefined;
}

interface EdgeFieldProps extends Pick<
  StepperFieldProps,
  'label' | 'error' | 'stepLabel' | 'disabled' | 'testId' | 'onChange' | 'onLeave'
> {
  /** The draft's text, in per cent. */
  readonly edge: string;
  /** The side in pixels when the field counts in pixels; null in per cent. */
  readonly sidePx: number | null;
}

/** One edge, in per cent or in whole pixels of the side it is measured along. */
function EdgeField({ label, error, edge, sidePx, onChange, onLeave, ...stepper }: EdgeFieldProps) {
  // The pixels as typed, for this visit: over 10 000 px a pixel may round to its neighbour, which
  // must not rewrite the field under the typing. True only for the side it was typed for.
  const [typed, setTyped] = useState<{
    readonly text: string;
    readonly edge: string;
    readonly sidePx: number;
  } | null>(null);
  if (sidePx === null) {
    return (
      <StepperField
        {...stepper}
        label={`${label} (%)`}
        error={error}
        value={edge}
        min={0}
        max={100}
        inputMode="decimal"
        onChange={onChange}
        onLeave={onLeave}
      />
    );
  }
  return (
    <StepperField
      {...stepper}
      label={`${label} (px)`}
      unit="px"
      error={error === undefined ? undefined : edgeMessage(error, sidePx)}
      value={
        typed?.edge === edge && typed.sidePx === sidePx ? typed.text : edgeInPixels(edge, sidePx)
      }
      min={0}
      max={sidePx}
      onChange={(text, settled) => {
        const next = edgeFromPixels(text, sidePx);
        setTyped(settled ? null : { text, edge: next, sidePx });
        onChange(next, settled);
      }}
      onLeave={() => {
        setTyped(null);
        onLeave();
      }}
    />
  );
}

/** One line about the zone, cut when a long zone name does not fit, so its room is known. */
function ZoneWarning({ children }: { readonly children: string }) {
  return (
    <p className="tx-layout-zone__warning">
      <Icon icon={TriangleExclamationPoint} size={16} />
      <Truncate>{children}</Truncate>
    </p>
  );
}

/**
 * One zone of the layout editor: a fieldset named after the zone (`zoneTitle`), so its actions
 * button, its name field, its Playlist select, its four edge Steppers and the link beside them have a name of their own
 * however many zones the layout has. The edges are the keyboard form of the whole editor; the size
 * line says in words what the preview draws. Focus coming into the fieldset selects the zone on
 * the preview.
 */
export function LayoutZoneFields({
  index,
  label,
  band,
  zone,
  errors,
  pixels,
  sizeLine,
  overlap,
  tooSmall,
  playlists,
  knownNames,
  disabled,
  readOnly,
  onName,
  onPlaylist,
  onEdge,
  onLeave,
  actions,
  selected,
  onSelect,
}: LayoutZoneFieldsProps) {
  const testId = `layout-zone-${String(index)}`;
  // A refused save says the overlap on the edge to move.
  const saidOnEdge = ZONE_SIDES.some((side) => errors?.[side]?.startsWith(OVERLAPS));
  const empty = playlists.some(({ id, itemCount }) => id === zone.playlistId && itemCount === 0);
  return (
    <div className="tx-layout-zone">
      <fieldset className="tx-layout-zone__fields" data-testid={testId} onFocus={onSelect}>
        <legend className="tx-layout-zone__legend">{zoneTitle(label, zone.name)}</legend>
        {/* First, as it is drawn: Tab meets it before the fields, inside the zone's group. */}
        {!readOnly && <div className="tx-layout-zone__actions">{actions}</div>}
        {/* Outside the legend, so the group's name stays the zone's. Always there for an
            editor, so selecting on focus moves no control from under a press. */}
        {!readOnly && (
          <p className="tx-layout-zone__selected">
            {selected && <span data-testid={`${testId}-selected`}>Selected</span>}
          </p>
        )}
        {/* A Viewer gets no empty box: only a name that was given. */}
        {(!readOnly || zone.name !== '') && (
          <Field
            label="Zone name"
            optional
            error={errors?.name}
            hint={
              readOnly
                ? undefined
                : `${String(zone.name.length)} of ${String(ABSOLUTE.maxZoneNameLength)} characters.`
            }
          >
            {(control) => (
              <TextInput
                {...control}
                width="full"
                value={zone.name}
                maxLength={ABSOLUTE.maxZoneNameLength}
                autoComplete="off"
                readOnly={disabled}
                data-testid={`${testId}-name`}
                onChange={(event) => {
                  onName(event.target.value);
                }}
                onBlur={onLeave}
              />
            )}
          </Field>
        )}
        <Field
          label="Playlist"
          error={errors?.playlistId}
          hint={
            band || empty || !readOnly ? (
              // One room for both, the more pressing first: the band's hint goes with the first
              // edge typed, and moves no field.
              <span className={cx('tx-layout-zone__under', !readOnly && 'is-kept')}>
                {band && !empty && guidanceText(LAYOUT_BAND_HINT, !readOnly)}
                {/* Always there for an editor: the words are announced when a choice brings them. */}
                {(empty || !readOnly) && (
                  <span
                    role="status"
                    className="tx-layout-zone__warning"
                    data-testid={`${testId}-empty`}
                  >
                    {empty && (
                      <>
                        <Icon icon={TriangleExclamationPoint} size={16} />
                        <span>{guidanceText(LAYOUT_EMPTY_PLAYLIST, !readOnly)}</span>
                      </>
                    )}
                  </span>
                )}
              </span>
            ) : undefined
          }
          required
        >
          {(control) => (
            <PlaylistSelect
              control={control}
              value={zone.playlistId}
              playlists={playlists}
              knownNames={knownNames}
              disabled={disabled}
              testId={`${testId}-playlist`}
              openTestId={`${testId}-open`}
              onChange={onPlaylist}
            />
          )}
        </Field>
        <div className="tx-layout-zone__edges">
          {ZONE_SIDES.map((side) => (
            <EdgeField
              key={side}
              label={SIDE_LABELS[side]}
              error={errors?.[side]}
              edge={zone[side]}
              sidePx={sidePixels(pixels, side)}
              stepLabel={`${label.toLowerCase()} ${side} edge`}
              disabled={disabled}
              testId={`${testId}-${side}`}
              onChange={(text, settled) => {
                onEdge(side, text, settled);
              }}
              onLeave={onLeave}
            />
          ))}
        </div>
        <div className="tx-layout-zone__size" data-testid={`${testId}-size`}>
          <p>{sizeLine}</p>
          {/* Always there for an editor: on a phone the next zone's fields are under it, and a
              press on one of them may make this zone overlap. */}
          {(!readOnly || overlap !== null || tooSmall) && (
            <div className="tx-layout-zone__checks">
              {overlap !== null && !saidOnEdge && <ZoneWarning>{overlap}</ZoneWarning>}
              {tooSmall && <ZoneWarning>Too small on this shape.</ZoneWarning>}
            </div>
          )}
        </div>
      </fieldset>
    </div>
  );
}

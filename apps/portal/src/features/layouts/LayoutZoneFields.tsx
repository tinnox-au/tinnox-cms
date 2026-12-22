import type { PlaylistSummaryDto } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { guidanceText, LAYOUT_BAND_HINT } from '../../lib/guidance.ts';
import type { Side } from '../../lib/layoutGeometry.ts';
import { ZONE_SIDES, type LayoutZoneDraft, type LayoutZoneErrors } from '../../lib/layouts.ts';
import { Field, Stepper } from '../../ui/index.ts';
import { PlaylistSelect } from '../shared/index.ts';
import './layouts.css';

const SIDE_LABELS: Readonly<Record<Side, string>> = {
  left: 'Left (%)',
  right: 'Right (%)',
  top: 'Top (%)',
  bottom: 'Bottom (%)',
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
  /** The zone's size on the chosen shape, in words (`zoneSizeLine`). */
  readonly sizeLine: string;
  readonly playlists: readonly PlaylistSummaryDto[];
  readonly knownNames: ReadonlyMap<string, string>;
  /** A save is running, or the role cannot change the layout: nothing can be changed. */
  readonly disabled: boolean;
  /** The role cannot change the layout: the band's hint states the fact only (SCR-18). */
  readonly readOnly: boolean;
  readonly onPlaylist: (playlistId: string) => void;
  /** `settled`: focus is not in that Stepper, so no blur will end the visit (Safari does not focus its buttons). */
  readonly onEdge: (side: Side, text: string, settled: boolean) => void;
  /** Focus left an edge field. */
  readonly onEdgeBlur: () => void;
  /** The zone's actions menu; none when read-only. */
  readonly actions: ReactNode;
  /** The zone is selected on the preview: the fieldset says so after its legend. */
  readonly selected: boolean;
  /** Focus came into the fieldset; none when read-only, where nothing is selected. */
  readonly onSelect: (() => void) | undefined;
}

/**
 * One zone of the layout editor: a fieldset named after the zone, so its Playlist select, its
 * four edge Steppers and the link beside them have a name of their own however many zones the
 * layout has. The edges are the keyboard form of the whole editor; the size line says in words
 * what the preview draws. Focus coming into the fieldset selects the zone on the preview.
 */
export function LayoutZoneFields({
  index,
  label,
  band,
  zone,
  errors,
  sizeLine,
  playlists,
  knownNames,
  disabled,
  readOnly,
  onPlaylist,
  onEdge,
  onEdgeBlur,
  actions,
  selected,
  onSelect,
}: LayoutZoneFieldsProps) {
  const testId = `layout-zone-${String(index)}`;
  return (
    <div className="tx-layout-zone">
      <fieldset className="tx-layout-zone__fields" data-testid={testId} onFocus={onSelect}>
        <legend className="tx-layout-zone__legend">{label}</legend>
        {/* Outside the legend, so the group's name stays the zone's. Always there for an
            editor, so selecting on focus moves no control from under a press. */}
        {!readOnly && (
          <p className="tx-layout-zone__selected">
            {selected && <span data-testid={`${testId}-selected`}>Selected</span>}
          </p>
        )}
        <Field
          label="Playlist"
          error={errors?.playlistId}
          hint={band ? guidanceText(LAYOUT_BAND_HINT, !readOnly) : undefined}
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
            // A visit ends when focus leaves the whole Stepper, its buttons included.
            <div
              key={side}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) onEdgeBlur();
              }}
            >
              <Field label={SIDE_LABELS[side]} error={errors?.[side]} required>
                {(control) => (
                  <Stepper
                    {...control}
                    value={zone[side]}
                    min={0}
                    max={100}
                    unit="%"
                    inputMode="decimal"
                    stepLabel={`${label.toLowerCase()} ${side} edge`}
                    disabled={disabled}
                    data-testid={`${testId}-${side}`}
                    onChange={(text) => {
                      const stepper = document.getElementById(control.id)?.closest('.tx-stepper');
                      onEdge(side, text, stepper?.contains(document.activeElement) !== true);
                    }}
                  />
                )}
              </Field>
            </div>
          ))}
        </div>
        <p className="tx-layout-zone__size" data-testid={`${testId}-size`}>
          {sizeLine}
        </p>
      </fieldset>
      {actions}
    </div>
  );
}

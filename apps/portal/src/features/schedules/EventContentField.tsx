import { ChevronDown, ExternalLink } from '../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Field,
  FieldGroup,
  Segmented,
  Truncate,
  VisuallyHidden,
} from '../../ui/index.ts';
import { LayoutPickerDialog, PlaylistSelect } from '../shared/index.ts';
import './schedules.css';
import type { EventContent } from './useEventContent.ts';

export interface EventContentFieldProps {
  readonly content: EventContent;
  /** The event's test id; the controls' begin with it. */
  readonly testId: string;
}

function PlaylistField({ content, testId }: EventContentFieldProps) {
  const { playlist, disabled } = content;
  return (
    <Field label="Playlist" error={playlist.error}>
      {(control) => (
        <PlaylistSelect
          control={control}
          value={playlist.value}
          playlists={playlist.options}
          knownNames={playlist.knownNames}
          disabled={disabled}
          testId={`${testId}-playlist`}
          openTestId={`${testId}-open`}
          onChange={playlist.choose}
        />
      )}
    </Field>
  );
}

function LayoutField({ content, testId }: EventContentFieldProps) {
  const { layout, disabled } = content;
  return (
    <Field label="Layout" hint={layout.note} error={layout.error}>
      {(control) => (
        <div className="tx-playlist-select">
          <Button
            id={control.id}
            className="tx-schedule-event__layout"
            trailingIcon={ChevronDown}
            aria-haspopup="dialog"
            aria-disabled={disabled || undefined}
            aria-describedby={control['aria-describedby']}
            // The field's label alone would be the name, and hide which layout is chosen.
            aria-label={`Layout: ${layout.text}`}
            data-testid={`${testId}-layout`}
            onClick={layout.openPicker}
          >
            <Truncate>{layout.text}</Truncate>
          </Button>
          {layout.href !== null && (
            <ButtonLink
              size="sm"
              variant="ghost"
              icon={ExternalLink}
              to={layout.href}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={`${testId}-open-layout`}
            >
              Open layout
              <VisuallyHidden>, in a new tab</VisuallyHidden>
            </ButtonLink>
          )}
        </div>
      )}
    </Field>
  );
}

/**
 * What an event shows: the choice between a playlist and a layout, then the picker of the one
 * chosen; only the playlist where no layout is offered. It draws `useEventContent` and decides
 * nothing. The two pickers share one cell, so nothing under them moves when the choice changes.
 */
export function EventContentField({ content, testId }: EventContentFieldProps) {
  if (!content.offered) return <PlaylistField content={content} testId={testId} />;
  const { layout } = content;
  return (
    <>
      <FieldGroup legend={content.legend}>
        <Segmented
          label={content.legend}
          options={content.choices}
          value={content.kind}
          disabled={content.disabled}
          onChange={content.chooseKind}
        />
      </FieldGroup>
      <div className="tx-schedule-event__pickers">
        <div data-off={content.kind !== 'playlist' || undefined}>
          <PlaylistField content={content} testId={testId} />
        </div>
        <div data-off={content.kind !== 'layout' || undefined}>
          <LayoutField content={content} testId={testId} />
        </div>
      </div>
      <LayoutPickerDialog
        open={layout.picking}
        currentId={layout.id}
        testId={`${testId}-layout-picker`}
        onClose={layout.closePicker}
        onConfirm={layout.choose}
      />
    </>
  );
}

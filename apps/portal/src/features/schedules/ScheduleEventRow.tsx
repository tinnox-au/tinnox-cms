import { localWallClock, type PlaylistSummaryDto } from '@tinnox/contracts';
import type { SyntheticEvent } from 'react';
import { guidanceText, SCHEDULE_EVENT_BELOW, SCHEDULE_EVENT_ENDED } from '../../lib/guidance.ts';
import { INCOMPLETE_DATE_TIME } from '../../lib/mediaDetailDraft.ts';
import { WEEKDAYS } from '../../lib/screenDetail.ts';
import {
  endsNextDay,
  eventDateNotes,
  type ScheduleEventDraft,
  type ScheduleEventErrors,
} from '../../lib/schedules.ts';
import { ArrowDown, ArrowUp, CircleExclamationPoint, Trash } from '../../ui/icons.ts';
import { Checkbox, Field, Icon, IconButton, StatusPill, TextInput } from '../../ui/index.ts';
import { PlaylistSelect, useNow } from '../shared/index.ts';
import './schedules.css';

export interface ScheduleEventRowProps {
  /** Position in the list, from 0. The event reads "Event {index + 1}". */
  readonly index: number;
  /** How many events the list holds. */
  readonly count: number;
  readonly event: ScheduleEventDraft;
  readonly errors: ScheduleEventErrors | undefined;
  readonly playlists: readonly PlaylistSummaryDto[];
  readonly knownNames: ReadonlyMap<string, string>;
  /** The first and last day are shown (`offersEventDates`). */
  readonly withDates: boolean;
  /** A save is running, or the role may not change schedules: nothing can be changed. */
  readonly disabled: boolean;
  /** The role may not change schedules: no move or remove buttons. */
  readonly readOnly: boolean;
  /** `slot` is the message the change makes stale. */
  readonly onChange: (change: Partial<ScheduleEventDraft>, slot: keyof ScheduleEventErrors) => void;
  readonly onMove: (delta: -1 | 1) => void;
  readonly onRemove: () => void;
}

function ErrorText({ id, message }: { readonly id: string; readonly message: string }) {
  return (
    <p id={id} className="tx-field__error">
      <Icon icon={CircleExclamationPoint} size={16} />
      <span>{message}</span>
    </p>
  );
}

/**
 * One weekly event of the schedule editor: a fieldset named "Event N", so every control in it
 * has a name of its own however many events the page holds. In tab order: the playlist and
 * the link to it, the days, start and end, first and last day, then move up, move down and
 * remove (not shown read-only).
 */
export function ScheduleEventRow({
  index,
  count,
  event,
  errors,
  playlists,
  knownNames,
  withDates,
  disabled,
  readOnly,
  onChange,
  onMove,
  onRemove,
}: ScheduleEventRowProps) {
  const number = index + 1;
  const testId = `schedule-event-${String(index)}`;
  // The key is unique on the page and stays with the event when it moves.
  const daysErrorId = `${testId}-${event.key}-days-error`;
  const timeErrorId = `${testId}-${event.key}-time-error`;
  const nextDayId = `${testId}-${event.key}-next-day`;
  const nextDay = endsNextDay(event);
  const timeInvalid = errors?.time !== undefined || undefined;
  const lastRunId = `${testId}-${event.key}-last-run`;
  // Drawn again with the clock, so the mark appears while the page is open.
  useNow(event.endDate !== '');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const notes = eventDateNotes(event, index, localWallClock(Date.now(), zone));

  // A half-typed date reports '' and fires no change, so it is also read on blur, which comes
  // before Save (as on the media details page).
  const typeDate =
    (field: 'startDate' | 'endDate') => (change: SyntheticEvent<HTMLInputElement>) => {
      if (disabled) return;
      const input = change.currentTarget;
      const text = input.validity.badInput ? INCOMPLETE_DATE_TIME : input.value;
      if (text !== event[field]) onChange({ [field]: text }, field);
    };
  const dateErrors = {
    startDate: errors?.startDate,
    endDate: errors?.endDate ?? errors?.dates,
  };
  const dateErrorId = (field: 'startDate' | 'endDate') => `${testId}-${event.key}-${field}-error`;
  const dateField = (field: 'startDate' | 'endDate', label: string, suffix: string) => (
    <Field label={label} optional>
      {(control) => (
        <TextInput
          {...control}
          aria-invalid={dateErrors[field] !== undefined || undefined}
          type="date"
          width="sm"
          value={event[field] === INCOMPLETE_DATE_TIME ? '' : event[field]}
          readOnly={disabled}
          aria-describedby={
            dateErrors[field] !== undefined
              ? dateErrorId(field)
              : notes.lastRun !== null
                ? lastRunId
                : undefined
          }
          data-testid={`${testId}-${suffix}`}
          onChange={typeDate(field)}
          onBlur={typeDate(field)}
        />
      )}
    </Field>
  );

  // At the end of the event's last line of fields, so the tab order ends with them.
  const actions = !readOnly && (
    <div className="tx-schedule-event__actions">
      <IconButton
        icon={ArrowUp}
        label={`Move event ${String(number)} up`}
        aria-disabled={index === 0 || disabled || undefined}
        data-testid={`${testId}-up`}
        onClick={() => {
          onMove(-1);
        }}
      />
      <IconButton
        icon={ArrowDown}
        label={`Move event ${String(number)} down`}
        aria-disabled={index === count - 1 || disabled || undefined}
        data-testid={`${testId}-down`}
        onClick={() => {
          onMove(1);
        }}
      />
      <IconButton
        icon={Trash}
        label={`Remove event ${String(number)}`}
        aria-disabled={disabled || undefined}
        data-testid={`${testId}-remove`}
        onClick={onRemove}
      />
    </div>
  );

  return (
    <li className="tx-schedule-event">
      <fieldset className="tx-schedule-event__fields" data-testid={testId}>
        <legend className="tx-schedule-event__legend">
          Event {number}{' '}
          {notes.ended && (
            <StatusPill tone="neutral" className="tx-schedule-event__ended">
              Ended
            </StatusPill>
          )}
        </legend>

        <Field label="Playlist" error={errors?.playlistId}>
          {(control) => (
            <PlaylistSelect
              control={control}
              value={event.playlistId}
              playlists={playlists}
              knownNames={knownNames}
              disabled={disabled}
              testId={`${testId}-playlist`}
              openTestId={`${testId}-open`}
              onChange={(playlistId) => {
                onChange({ playlistId }, 'playlistId');
              }}
            />
          )}
        </Field>

        <fieldset className="tx-field tx-schedule-event__days">
          <legend className="tx-field__label">Days</legend>
          <div className="tx-field-group__controls">
            {WEEKDAYS.map((name, day) => (
              <Checkbox
                key={day}
                // The short form is what is seen; the full name is what is read out.
                label={
                  <>
                    <span aria-hidden="true">{name.slice(0, 3)}</span>
                    <span className="tx-visually-hidden">{name}</span>
                  </>
                }
                checked={event.days[day] === true}
                disabled={disabled}
                aria-invalid={errors?.days !== undefined || undefined}
                aria-describedby={errors?.days !== undefined ? daysErrorId : undefined}
                data-testid={`${testId}-day-${String(day)}`}
                onChange={(checked) => {
                  onChange(
                    { days: event.days.map((on, at) => (at === day ? checked : on)) },
                    'days',
                  );
                }}
              />
            ))}
          </div>
          {errors?.days !== undefined && <ErrorText id={daysErrorId} message={errors.days} />}
        </fieldset>

        <div className="tx-schedule-event__row">
          <div className="tx-schedule-event__times">
            <Field label="Start">
              {(control) => (
                <TextInput
                  {...control}
                  aria-invalid={timeInvalid}
                  type="time"
                  width="sm"
                  value={event.start}
                  readOnly={disabled}
                  aria-describedby={errors?.time !== undefined ? timeErrorId : undefined}
                  data-testid={`${testId}-start`}
                  onChange={(change) => {
                    onChange({ start: change.target.value }, 'time');
                  }}
                />
              )}
            </Field>
            <Field label="End">
              {(control) => (
                <TextInput
                  {...control}
                  aria-invalid={timeInvalid}
                  type="time"
                  width="sm"
                  value={event.end}
                  readOnly={disabled}
                  aria-describedby={
                    errors?.time !== undefined ? timeErrorId : nextDay ? nextDayId : undefined
                  }
                  data-testid={`${testId}-end`}
                  onChange={(change) => {
                    onChange({ end: change.target.value }, 'time');
                  }}
                />
              )}
            </Field>
          </div>
          {!withDates && actions}
        </div>
        {nextDay && (
          <p id={nextDayId} className="tx-field__hint" data-testid={`${testId}-next-day`}>
            Ends the next day.
          </p>
        )}
        {/* 00:00 to 00:00 is the whole day; a time field cannot say so by itself. */}
        {event.start === '00:00' && event.end === '00:00' && (
          <p className="tx-field__hint" data-testid={`${testId}-all-day`}>
            The whole day.
          </p>
        )}
        {errors?.time !== undefined && <ErrorText id={timeErrorId} message={errors.time} />}

        {withDates && (
          <div className="tx-schedule-event__row">
            <div className="tx-schedule-event__times">
              {dateField('startDate', 'First day', 'start-date')}
              {dateField('endDate', 'Last day', 'end-date')}
            </div>
            {actions}
          </div>
        )}
        {dateErrors.startDate !== undefined && (
          <ErrorText id={dateErrorId('startDate')} message={dateErrors.startDate} />
        )}
        {dateErrors.endDate !== undefined && (
          <ErrorText id={dateErrorId('endDate')} message={dateErrors.endDate} />
        )}
        {notes.lastRun !== null && (
          <p id={lastRunId} className="tx-field__hint" data-testid={`${testId}-last-run`}>
            {notes.lastRun}
          </p>
        )}
        {notes.ended && (
          <p className="tx-field__hint" data-testid={`${testId}-ended`}>
            {guidanceText(SCHEDULE_EVENT_ENDED, !readOnly)}
          </p>
        )}
        {notes.belowOthers && (
          <p className="tx-field__hint" data-testid={`${testId}-below`}>
            {guidanceText(SCHEDULE_EVENT_BELOW, !readOnly)}
          </p>
        )}
      </fieldset>
    </li>
  );
}

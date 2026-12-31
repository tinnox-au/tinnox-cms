import { localWallClock } from '@tinnox/contracts';
import type { SyntheticEvent } from 'react';
import { guidanceText, SCHEDULE_EVENT_ENDED } from '../../lib/guidance.ts';
import { INCOMPLETE_DATE_TIME } from '../../lib/mediaDetailDraft.ts';
import {
  eventDateNotes,
  type EventDateNotes,
  type ScheduleEventDraft,
  type ScheduleEventErrors,
} from '../../lib/schedules.ts';
import { useOnTick } from '../shared/useNow.ts';

export interface EventDatesOptions {
  readonly event: ScheduleEventDraft;
  /** Position in the list, from 0. */
  readonly index: number;
  readonly errors: ScheduleEventErrors | undefined;
  readonly disabled: boolean;
  /** The role may not change schedules: a note then gives no instruction. */
  readonly readOnly: boolean;
  readonly onChange: (change: Partial<ScheduleEventDraft>, slot: 'startDate' | 'endDate') => void;
}

export interface EventDateField {
  readonly error: string | undefined;
  /** All of it goes on the input: without `onBlur` a half-typed day is saved as "no limit". */
  readonly input: {
    readonly value: string;
    readonly onChange: (change: SyntheticEvent<HTMLInputElement>) => void;
    readonly onBlur: (change: SyntheticEvent<HTMLInputElement>) => void;
  };
}

export interface EventDates {
  readonly notes: EventDateNotes;
  /** What to say of an event whose last run is over; null while it is not. */
  readonly endedNote: string | null;
  readonly startDate: EventDateField;
  readonly endDate: EventDateField;
}

/** The two date fields of one event, and what there is to say about its dates now. */
export function useEventDates({
  event,
  index,
  errors,
  disabled,
  readOnly,
  onChange,
}: EventDatesOptions): EventDates {
  const notesNow = () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return eventDateNotes(event, index, localWallClock(Date.now(), zone));
  };
  // Drawn again once its last run is over, so the mark appears while the page is open.
  useOnTick(() => notesNow().ended, event.endDate !== '');

  const field = (day: 'startDate' | 'endDate', error: string | undefined): EventDateField => {
    // A half-typed date reports '' and fires no change, so it is also read on blur, which comes
    // before Save (as on the media details page).
    const read = (change: SyntheticEvent<HTMLInputElement>) => {
      if (disabled) return;
      const { validity, value } = change.currentTarget;
      const text = validity.badInput ? INCOMPLETE_DATE_TIME : value;
      if (text !== event[day]) onChange({ [day]: text }, day);
    };
    const value = event[day] === INCOMPLETE_DATE_TIME ? '' : event[day];
    return { error, input: { value, onChange: read, onBlur: read } };
  };

  const notes = notesNow();
  return {
    notes,
    endedNote: notes.ended ? guidanceText(SCHEDULE_EVENT_ENDED[event.kind], !readOnly) : null,
    startDate: field('startDate', errors?.startDate),
    // What is wrong with the two together is said at the last day, as in the error summary.
    endDate: field('endDate', errors?.endDate ?? errors?.dates),
  };
}

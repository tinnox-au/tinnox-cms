import type { SiteDto, WorkingHours } from '@tinnox/contracts';
import { useRef, useState } from 'react';
import type { DraftSave } from '../../../hooks/useDraftSave.ts';
import {
  validateWorkingHours,
  WEEKDAYS,
  type WorkingDayDraft,
  type WorkingHoursDraft,
} from '../../../lib/screenDetail.ts';
import { savedWords, type StaleWords } from '../../../lib/writeFailure.ts';
import { CircleExclamationPoint } from '../../../ui/icons.ts';
import {
  Button,
  Checkbox,
  WriteErrorNotice,
  FieldGroup,
  Icon,
  Switch,
  TextInput,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { focusSaveOnDiscard } from './focusSaveOnDiscard.ts';

const FORM_ERROR_ID = 'screen-detail-hours-form-error';

/** What a 409 `stale` says (D24): the hours are replaced whole, and others were stored since. */
const HOURS_STALE: StaleWords = {
  title: 'These working hours were saved after the version you are editing',
  detail:
    'They were saved by someone else, from another tab or window, or by an earlier save of yours whose answer was lost. Your changes are still here, but they were not saved, and every save is refused until you load the current version. Loading it discards your unsaved changes, so note anything you want to keep first.',
};

export interface WorkingHoursTabProps {
  /** Null when the screen's site is not among the organisation's sites. */
  readonly site: SiteDto | null;
  /**
   * The hours as edited and their save, kept by the page so both outlive the tab (FCX-03).
   * Read-only for a role that may not change working hours: they are shown and nothing is sent.
   */
  readonly form: DraftSave<WorkingHoursDraft, WorkingHours | null>;
}

/** When the screen shows content: always, or on chosen days between two times. */
export function WorkingHoursTab({ site, form }: WorkingHoursTabProps) {
  const { draft: value, dirty, locked, readOnly } = form;
  const saving = form.pending;
  // Messages are shown from the first attempt to save, until the hours are as stored again (a
  // save that went through, or a discard).
  const [attempted, setAttempted] = useState(false);
  if (attempted && !dirty) setAttempted(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const result = validateWorkingHours(value);
  const errors = attempted && !result.ok ? result.errors : null;
  const formError = errors?.form ?? null;

  const change = (next: WorkingHoursDraft) => {
    form.edit(next);
  };
  const changeDay = (index: number, day: Partial<WorkingDayDraft>) => {
    change({
      ...value,
      days: value.days.map((current, at) => (at === index ? { ...current, ...day } : current)),
    });
  };

  const save = () => {
    if (readOnly || saving || !dirty) return;
    setAttempted(true);
    if (!result.ok) {
      // Once the messages have rendered, take focus to the first problem so it is read.
      window.requestAnimationFrame(() => {
        const root = rootRef.current;
        (
          root?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
          root?.querySelector<HTMLElement>('.tx-screen-detail-hours__day input')
        )?.focus();
      });
      return;
    }
    form.submit(result.value);
  };

  // After a 409 stale the hours as last read here are out of date: discarding loads the current
  // ones instead (FE-4 of the group E review).
  const discard = () => {
    if (form.failure?.kind === 'stale') form.reloadCurrent();
    else form.discard();
  };

  return (
    <div ref={rootRef} className="tx-screen-detail-hours" data-testid="screen-detail-working-hours">
      {readOnly && <ReadOnlyNote>Editors change working hours.</ReadOnlyNote>}
      <WriteErrorNotice
        failure={form.failure}
        {...savedWords('The working hours were not saved', 'The screen')}
        stale={HOURS_STALE}
        onReload={form.reloadCurrent}
        onDismiss={form.dismissFailure}
      />
      <Switch
        label="Always on"
        checked={value.alwaysOn}
        disabled={locked}
        data-testid="screen-detail-always-on"
        onChange={(alwaysOn) => {
          change({ ...value, alwaysOn });
        }}
      />
      {!value.alwaysOn && (
        <FieldGroup
          legend="Hours"
          hint={`Times are in ${site?.timezone ?? "the screen's site time zone"}. Outside these hours the screen shows black.`}
        >
          {WEEKDAYS.map((name, index) => {
            const day = value.days[index];
            if (day === undefined) return null;
            const error = errors?.days[index] ?? null;
            const errorId = `screen-detail-hours-${String(index)}-error`;
            return (
              <div key={index} className="tx-screen-detail-hours__day">
                <Checkbox
                  label={name}
                  checked={day.open}
                  disabled={locked}
                  // Save focuses Monday when no day is chosen; this makes the message read.
                  aria-describedby={index === 0 && formError !== null ? FORM_ERROR_ID : undefined}
                  onChange={(open) => {
                    changeDay(index, { open });
                  }}
                />
                <div className="tx-screen-detail-pair">
                  <TextInput
                    type="time"
                    width="sm"
                    aria-label={`${name} start`}
                    value={day.start}
                    disabled={!day.open}
                    readOnly={locked}
                    aria-invalid={error !== null || undefined}
                    aria-describedby={error === null ? undefined : errorId}
                    onChange={(event) => {
                      changeDay(index, { start: event.target.value });
                    }}
                  />
                  <TextInput
                    type="time"
                    width="sm"
                    aria-label={`${name} end`}
                    value={day.end}
                    disabled={!day.open}
                    readOnly={locked}
                    aria-invalid={error !== null || undefined}
                    aria-describedby={error === null ? undefined : errorId}
                    onChange={(event) => {
                      changeDay(index, { end: event.target.value });
                    }}
                  />
                </div>
                {error !== null && (
                  <p id={errorId} className="tx-field__error">
                    <Icon icon={CircleExclamationPoint} size={16} />
                    <span>{error}</span>
                  </p>
                )}
              </div>
            );
          })}
          {formError !== null && (
            <p id={FORM_ERROR_ID} className="tx-field__error">
              <Icon icon={CircleExclamationPoint} size={16} />
              <span>{formError}</span>
            </p>
          )}
        </FieldGroup>
      )}
      {!readOnly && (
        <div className="tx-screen-detail-form__actions">
          <Button
            variant="primary"
            busy={saving}
            aria-disabled={!dirty || undefined}
            onClick={save}
            data-testid="screen-detail-working-hours-save"
          >
            Save working hours
          </Button>
          {dirty && (
            <Button
              ref={focusSaveOnDiscard}
              variant="ghost"
              aria-disabled={saving || undefined}
              onClick={discard}
            >
              Discard changes
            </Button>
          )}
          {dirty && <span className="tx-screen-detail-unsaved">Unsaved changes</span>}
        </div>
      )}
    </div>
  );
}

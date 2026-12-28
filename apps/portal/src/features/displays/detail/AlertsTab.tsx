import { alertDelayText, type DisplayDto } from '@tinnox/contracts';
import { Link } from 'react-router-dom';
import type { DraftSave } from '../../../hooks/useDraftSave.ts';
import { SCREEN_ALERT_ADDRESSES } from '../../../lib/guidance.ts';
import { ALERT_DELAY_PRESETS, type AlertsDraft } from '../../../lib/screenDetail.ts';
import { savedWords } from '../../../lib/writeFailure.ts';
import { Button, Checkbox, WriteErrorNotice, Field, Select } from '../../../ui/index.ts';
import { Guidance } from '../../shared/Guidance.tsx';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { focusSaveOnDiscard } from './focusSaveOnDiscard.ts';

export interface AlertsTabProps {
  readonly display: DisplayDto;
  /**
   * The settings as edited and their save, kept by the page so both outlive the tab (FCX-03).
   * Read-only for a role that may not change alerts (`screen.alerts`): the settings are shown
   * and nothing is sent. The save sends only the setting that changed (useScreenDrafts.ts).
   */
  readonly form: DraftSave<AlertsDraft>;
}

/**
 * When to e-mail the organisation's alert addresses about this screen. Alerts change nothing on
 * the player, so a save does not refresh the push state.
 */
export function AlertsTab({ display, form }: AlertsTabProps) {
  const { draft: value, dirty, locked, readOnly } = form;
  const saving = form.pending;
  const minutes = value.alertOfflineMinutes;
  // A delay set through the API that is not a preset still shows as it is, and stays a choice
  // after another one is picked.
  const delays = [
    ...new Set<number>([
      ...ALERT_DELAY_PRESETS,
      ...[display.alertOfflineMinutes, minutes].filter((m) => m !== null),
    ]),
  ].sort((a, b) => a - b);

  const change = (next: AlertsDraft) => {
    form.edit(next);
  };

  const save = () => {
    if (dirty) form.submit();
  };

  return (
    <div className="tx-screen-detail-alerts" data-testid="screen-detail-alerts">
      {readOnly && <ReadOnlyNote>Editors change this screen’s alerts.</ReadOnlyNote>}
      <p className="tx-screen-detail-note">
        <Guidance
          text={SCREEN_ALERT_ADDRESSES}
          permission="alerts.manage"
          // The link opens the list of addresses, which a read-only organisation still reads.
          use="look"
          action={
            <Link to="/settings/alerts" data-testid="screen-detail-alerts-addresses">
              Alert addresses
            </Link>
          }
        />
      </p>
      <WriteErrorNotice
        failure={form.failure}
        {...savedWords('The alerts were not saved', 'The screen')}
        onDismiss={form.dismissFailure}
      />
      <Field
        label="E-mail when this screen stops reporting"
        hint="The delay counts only time inside the screen’s working hours; closed hours pause it."
      >
        {(control) => (
          <Select
            {...control}
            width="md"
            value={minutes === null ? 'off' : String(minutes)}
            disabled={locked}
            data-testid="screen-detail-alert-delay"
            onChange={(event) => {
              const next = event.target.value;
              change({ ...value, alertOfflineMinutes: next === 'off' ? null : Number(next) });
            }}
          >
            <option value="off">Off</option>
            {delays.map((delay) => (
              <option key={delay} value={String(delay)}>
                {alertDelayText(delay)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {minutes !== null && (
        <Checkbox
          label="Also e-mail when it reports again"
          checked={value.alertBackOnline}
          disabled={locked}
          data-testid="screen-detail-alert-back"
          onChange={(alertBackOnline) => {
            change({ ...value, alertBackOnline });
          }}
        />
      )}
      {!readOnly && (
        <div className="tx-screen-detail-form__actions">
          <Button
            variant="primary"
            busy={saving}
            aria-disabled={!dirty || undefined}
            onClick={save}
            data-testid="screen-detail-alerts-save"
          >
            Save alerts
          </Button>
          {dirty && (
            <Button
              ref={focusSaveOnDiscard}
              variant="ghost"
              aria-disabled={saving || undefined}
              onClick={form.discard}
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

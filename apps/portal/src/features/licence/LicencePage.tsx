import { LICENCE_SUMMARY_MAX, type LicenceSummaryItem } from '@tinnox/contracts';
import {
  firstDayLabel,
  lastDayLabel,
  LICENCE_KIND_LABELS,
  LICENCE_PLAN_LABELS,
  LICENCE_STATE_TONES,
  LICENCE_STATUS_LABELS,
  LICENCE_STATUS_TONES,
  licenceStateLabel,
  licenceStateLine,
  parkedCount,
  parkedNotice,
  parkingSoonSummary,
  screensInUseText,
  screensLabel,
} from '../../lib/licence.ts';
import { formatCount } from '../../lib/dashboard.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import {
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  Fact,
  Facts,
  StatusPill,
  type DataTableColumn,
} from '../../ui/index.ts';
import { MonitorCheck } from '../../ui/icons.ts';
import { ParkingText } from '../shared/ParkingText.tsx';

/**
 * The days of a void licence: it never counted (staff voided a mistake), so it has neither a
 * first nor a last day, as the staff tool prints it. A word, not a dash, so it is read aloud.
 */
const NEVER_COUNTED = 'Never counted';

const COLUMNS: readonly DataTableColumn<LicenceSummaryItem>[] = [
  {
    id: 'number',
    header: 'Licence number',
    nowrap: true,
    cell: (licence) => (
      <span className="tx-mono" translate="no">
        {licence.number}
      </span>
    ),
  },
  // Where the columns do not fit (a phone, a tablet in portrait), Plan and First day leave
  // first, then Kind and Screens, then Last day: the number and its status always stay.
  {
    id: 'kind',
    header: 'Kind',
    priority: 3,
    cell: (licence) => LICENCE_KIND_LABELS[licence.kind],
  },
  {
    id: 'plan',
    header: 'Plan',
    priority: 4,
    cell: (licence) => LICENCE_PLAN_LABELS[licence.plan],
  },
  {
    id: 'screens',
    header: 'Screens',
    numeric: true,
    priority: 3,
    cell: (licence) => screensLabel(licence.screens),
  },
  {
    id: 'first',
    header: 'First day',
    numeric: true,
    nowrap: true,
    priority: 4,
    cell: (licence) =>
      licence.status === 'void' ? NEVER_COUNTED : firstDayLabel(licence.startsAt),
  },
  {
    id: 'last',
    header: 'Last day',
    numeric: true,
    nowrap: true,
    priority: 2,
    cell: (licence) => (licence.status === 'void' ? NEVER_COUNTED : lastDayLabel(licence.endsAt)),
  },
  {
    id: 'status',
    header: 'Status',
    width: '140px',
    cell: (licence) => (
      <StatusPill tone={LICENCE_STATUS_TONES[licence.status]}>
        {LICENCE_STATUS_LABELS[licence.status]}
      </StatusPill>
    ),
  },
];

/**
 * The organisation's licences, read-only, for every role (docs/licence-phase-1-build-spec.md
 * section 7): its state and the screens in use at the top, then each licence with its licence
 * number, kind (licence or trial, docs/licence-trials-design.md section 3.7), plan, screens, first
 * and last day (Sydney days, as the paperwork names them) and status. Fed from the session, which carries the 50 newest; TINNOX staff write every licence,
 * so the page offers nothing to change.
 */
export function LicencePage() {
  const { licence } = useSession();
  const capped = licence.licences.length >= LICENCE_SUMMARY_MAX;
  // Parked screens (docs/licence-parked-screens-design.md sections 3.9 and 3.10).
  const parked = parkedCount(licence);
  const over = parkedNotice(licence);
  const soon = parkingSoonSummary(licence);
  return (
    <Page title="Licence">
      <div className="tx-stack" data-testid="licence-page">
        <Card as="section" aria-labelledby="licence-state-title">
          <CardHeader id="licence-state-title" title="This organisation" />
          <div className="tx-stack">
            <Facts>
              <Fact label="State" testId="licence-state">
                <StatusPill tone={LICENCE_STATE_TONES[licence.state]}>
                  {licenceStateLabel(licence)}
                </StatusPill>
              </Fact>
              <Fact label="Screens" testId="licence-screens">
                {screensInUseText(licence)}
                {parked > 0 && ` (${formatCount(parked)} parked)`}
              </Fact>
            </Facts>
            <p data-testid="licence-state-line">{licenceStateLine(licence)}</p>
            {over !== null && (
              <p data-testid="licence-over-limit">
                <ParkingText words={over} />
              </p>
            )}
            {soon !== null && (
              <p data-testid="licence-parking-soon">
                <ParkingText words={soon} />
              </p>
            )}
          </div>
        </Card>

        <section className="tx-stack" aria-labelledby="licence-list-title">
          <h2 id="licence-list-title" className="tx-h2">
            Licences
          </h2>
          {licence.licences.length === 0 ? (
            <Card flush>
              <EmptyState icon={MonitorCheck} title="No licences yet" level={3}>
                TINNOX writes the organisation’s first licence when it switches it on.
              </EmptyState>
            </Card>
          ) : (
            <>
              <p className="tx-muted" data-testid="licence-days-note">
                Days are in Sydney time, as on the paperwork. The last day counts in full, unless
                TINNOX ended the licence part-way through that day.
              </p>
              <div data-testid="licence-table">
                <DataTable
                  caption="Licences"
                  columns={COLUMNS}
                  rows={licence.licences}
                  rowId={(row) => row.number}
                  rowTestId={(row) => `licence-row-${row.number}`}
                  density="compact"
                />
              </div>
              {capped && (
                <p className="tx-muted" data-testid="licence-capped">
                  The {LICENCE_SUMMARY_MAX} newest licences are listed. Any older ones are not shown
                  here.
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </Page>
  );
}

import {
  LICENCE_CONTACT_LINE,
  LICENCE_NOTICES_LISTED_MAX,
  LICENCE_SUMMARY_MAX,
  type LicenceContactSummary,
  type LicenceNoticeSent,
  type LicenceSummary,
  type LicenceSummaryItem,
} from '@tinnox/contracts';
import {
  firstDayLabel,
  lastDayLabel,
  LICENCE_KIND_LABELS,
  LICENCE_PLAN_LABELS,
  LICENCE_STATE_TONES,
  LICENCE_STATUS_LABELS,
  LICENCE_STATUS_TONES,
  licenceNoticeName,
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
import { Inbox, MonitorCheck } from '../../ui/icons.ts';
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

// The two cards of the licence contacts and the notices sent (docs/licence-email-phase-design.md
// section 6.6; decision 22, points 2 and 4; words final with item 45, decision 23, and decision 32).

const CONTACT_COLUMNS: readonly DataTableColumn<LicenceContactSummary>[] = [
  {
    id: 'address',
    header: 'Address',
    grow: true,
    cell: (contact) => (
      <span className="tx-break" translate="no">
        {contact.email}
      </span>
    ),
  },
  {
    id: 'confirmed',
    header: 'Confirmed',
    width: '180px',
    cell: (contact) =>
      contact.confirmed ? (
        <StatusPill tone="ok">Confirmed</StatusPill>
      ) : (
        <StatusPill tone="neutral">Not confirmed yet</StatusPill>
      ),
  },
];

/** The addresses TINNOX records for licence notices, and whether each has confirmed. */
function ContactsCard({ contacts }: { readonly contacts: readonly LicenceContactSummary[] }) {
  return (
    <Card as="section" flush aria-labelledby="licence-contacts-title">
      <div className="tx-card__head">
        <CardHeader id="licence-contacts-title" title="Licence contacts" />
      </div>
      {contacts.length === 0 ? (
        <EmptyState icon={Inbox} title="No licence contacts" level={3} variant="inline">
          No licence notice is sent until TINNOX records an address and it confirms. To add one, ask
          TINNOX.
        </EmptyState>
      ) : (
        <>
          <p className="tx-card__note" data-testid="licence-contacts-lead">
            TINNOX sends licence notices to the confirmed addresses below. To change the list, ask
            TINNOX.
            {contacts.every((contact) => !contact.confirmed) &&
              ' No address below has confirmed yet, so no notice is sent until one does.'}
          </p>
          <DataTable
            caption="Licence contacts"
            columns={CONTACT_COLUMNS}
            rows={contacts}
            rowId={(contact) => contact.email}
            testId="licence-contacts"
            density="compact"
          />
        </>
      )}
    </Card>
  );
}

/** The notices handed over to the licence contacts, newest first: one line per e-mail. */
function NoticesCard({ licence }: { readonly licence: LicenceSummary }) {
  const notices = licence.notices ?? [];
  const columns: readonly DataTableColumn<LicenceNoticeSent>[] = [
    { id: 'notice', header: 'Notice', grow: true, cell: (n) => licenceNoticeName(n, licence) },
    {
      id: 'sent',
      header: 'Sent',
      numeric: true,
      nowrap: true,
      cell: (notice) => firstDayLabel(notice.sentAt),
    },
  ];
  return (
    <Card as="section" flush aria-labelledby="licence-notices-title">
      <div className="tx-card__head">
        <CardHeader id="licence-notices-title" title="Notices sent" />
      </div>
      {notices.length === 0 ? (
        <EmptyState icon={Inbox} title="No notices sent yet" level={3} variant="inline">
          No licence notice has been e-mailed to this organisation’s licence contacts.
        </EmptyState>
      ) : (
        <>
          <p className="tx-card__note tx-muted" data-testid="licence-notices-note">
            Days are in Sydney time.
            {notices.length >= LICENCE_NOTICES_LISTED_MAX &&
              ` The ${String(LICENCE_NOTICES_LISTED_MAX)} newest notices are listed. Any older ones are in the activity log.`}
          </p>
          <DataTable
            caption="Notices sent"
            columns={columns}
            rows={notices}
            rowId={(notice) => `${notice.kind}-${notice.sentAt}`}
            testId="licence-notices"
            density="compact"
          />
        </>
      )}
    </Card>
  );
}

/**
 * The organisation's licences, read-only, for every role (docs/licence-phase-1-build-spec.md
 * section 7): its state and the screens in use at the top, then each licence with its licence
 * number, kind (licence or trial, docs/licence-trials-design.md section 3.7), plan, screens, first
 * and last day (Sydney days) and status. Fed from the session, which carries the 50 newest; TINNOX
 * staff or a payment writes every licence, so the page offers nothing to change.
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
            {/* For every role, when a licence that a payment wrote ends the cover, or ended it
                (docs/licence-stripe-design.md section 8.2). No full stop after it. */}
            {licence.paidUntil !== null && (
              <p data-testid="licence-paid-until">Paid until {lastDayLabel(licence.paidUntil)}</p>
            )}
            {/* TINNOX's contact line (decision 23, point 1), for Owners and Admins: the roles the
                session gives the contacts to, as the contacts card below. No full stop after it. */}
            {licence.contacts !== undefined && (
              <p data-testid="licence-contact-line">
                Contact TINNOX:{' '}
                <span className="tx-break" translate="no">
                  {LICENCE_CONTACT_LINE}
                </span>
              </p>
            )}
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
                The first licence shows here once TINNOX switches it on or its invoice is paid.
              </EmptyState>
            </Card>
          ) : (
            <>
              <p className="tx-muted" data-testid="licence-days-note">
                Days are in Sydney time. The last day counts in full, unless TINNOX ended the
                licence part-way through that day.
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

        {/* For Owners and Admins: the session carries these two only for them. */}
        {licence.contacts !== undefined && <ContactsCard contacts={licence.contacts} />}
        {licence.notices !== undefined && <NoticesCard licence={licence} />}
      </div>
    </Page>
  );
}

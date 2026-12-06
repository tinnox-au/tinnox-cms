import type { EmergencyContent, EmergencyScreenRow, EmergencySeverity } from '@tinnox/contracts';
import {
  EMERGENCY_SEVERITY_LABELS,
  SCREEN_STATUS_WORDS,
  SEVERITY_TONE,
} from '../../lib/emergency.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  Info,
  Megaphone,
  OctagonExclamationPoint,
  TriangleExclamationPoint,
  type IconComponent,
} from '../../ui/icons.ts';
import { Button, cx, DataTable, Icon, StatusPill, type DataTableColumn } from '../../ui/index.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { useContext } from 'react';
import { EmergencyContext } from './useEmergency.ts';
import './emergency.css';

/** The shape beside each severity's word (section 9: never colour alone). */
export const SEVERITY_ICON: { readonly [S in EmergencySeverity]: IconComponent } = {
  emergency: OctagonExclamationPoint,
  warning: TriangleExclamationPoint,
  notice: Info,
};

/** The severity as its shape and its word: "Emergency", "Warning", "Notice". */
export function SeverityLabel({ severity }: { readonly severity: EmergencySeverity }) {
  return (
    <span
      className={cx('tx-emergency-severity', `tx-emergency-severity--${SEVERITY_TONE[severity]}`)}
    >
      <Icon icon={SEVERITY_ICON[severity]} size={16} />
      <span>{EMERGENCY_SEVERITY_LABELS[severity]}</span>
    </span>
  );
}

/**
 * The message as the screens will draw it, in the portal's colours: the severity's word and
 * shape at the top, the heading, the message with its line breaks. Text only (decision B). Each
 * player fits it to its own screen's shape (section 9), so this is a likeness, not the screen.
 */
export function MessagePreview({
  severity,
  content,
  label = 'Preview',
}: {
  readonly severity: EmergencySeverity;
  readonly content: EmergencyContent;
  readonly label?: string;
}) {
  const heading = content.heading.trim();
  const body = content.body.trim();
  return (
    <figure className="tx-emergency-preview" data-testid="emergency-preview">
      <figcaption className="tx-small tx-muted">{label}</figcaption>
      <div
        className={cx(
          'tx-emergency-preview__screen',
          `tx-emergency-preview__screen--${SEVERITY_TONE[severity]}`,
        )}
      >
        <p className="tx-emergency-preview__word">
          <Icon icon={SEVERITY_ICON[severity]} size={20} />
          <span>{EMERGENCY_SEVERITY_LABELS[severity]}</span>
        </p>
        <p className="tx-emergency-preview__heading">
          {heading === '' ? <span className="tx-emergency-preview__empty">Heading</span> : heading}
        </p>
        {body !== '' && <p className="tx-emergency-preview__body">{body}</p>}
      </div>
    </figure>
  );
}

/**
 * "Send emergency message", for holders of `emergency.trigger` only (Admins and Owners,
 * decision A): hidden, not disabled, for everyone else. It opens the one panel of
 * `EmergencyProvider` (AppShell); a page rendered without the shell (a page's own test) has
 * none, and shows no button.
 */
export function SendEmergencyButton({ size = 'md' }: { readonly size?: 'sm' | 'md' }) {
  const canSend = useCan('emergency.trigger');
  const emergency = useContext(EmergencyContext);
  if (!canSend || emergency === null) return null;
  const { openSend } = emergency;
  return (
    <Button
      variant="danger"
      size={size}
      icon={Megaphone}
      onClick={openSend}
      data-testid="emergency-send"
    >
      Send emergency message
    </Button>
  );
}

/** One screen's status as its player reported it: the word with its dot, never the dot alone. */
export function ScreenStatusCell({ row }: { readonly row: EmergencyScreenRow }) {
  const words = SCREEN_STATUS_WORDS[row.status];
  return (
    <span className="tx-emergency-status">
      <StatusPill tone={words.tone}>{words.label}</StatusPill>
      <span className="tx-small tx-muted">{words.detail}</span>
    </span>
  );
}

function reportedCell(row: EmergencyScreenRow): string {
  if (row.firstReportedAt !== null) return formatTimestamp(row.firstReportedAt);
  return row.status === 'ended' ? 'Never reported' : 'Not yet';
}

/**
 * The per-screen table of section 6: each targeted screen, what its player reported, when it
 * first reported showing the message and its last report.
 */
export function ScreenStatusTable({
  rows,
  loading,
  caption,
}: {
  readonly rows: readonly EmergencyScreenRow[];
  readonly loading: boolean;
  readonly caption: string;
}) {
  const columns: readonly DataTableColumn<EmergencyScreenRow>[] = [
    {
      id: 'screen',
      header: 'Screen',
      grow: true,
      cell: (row) => (
        <span translate="no" title={row.display.name}>
          {row.display.name}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Player reported',
      width: '300px',
      cell: (row) => <ScreenStatusCell row={row} />,
    },
    {
      id: 'first',
      header: 'First reported showing',
      width: '200px',
      priority: 2,
      cell: reportedCell,
    },
    {
      id: 'last',
      header: 'Last report',
      width: '200px',
      priority: 3,
      cell: (row) => (row.lastReportAt === null ? 'Never' : formatTimestamp(row.lastReportAt)),
    },
  ];
  return (
    <DataTable
      caption={caption}
      columns={columns}
      rows={rows}
      rowId={(row) => row.display.id}
      loading={loading}
      loadingRows={3}
      rowTestId={(row) => `emergency-screen-${row.display.id}`}
      density="compact"
    />
  );
}

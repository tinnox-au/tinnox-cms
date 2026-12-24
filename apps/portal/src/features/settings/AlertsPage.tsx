import {
  MAX_ALERT_RECIPIENTS,
  type AlertRecipientDto,
  type AlertRecipientStatus,
} from '@tinnox/contracts';
import { useCallback, useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { ALERT_ADDRESS_BACK, ALERT_ADDRESSES_EMPTY, guidanceText } from '../../lib/guidance.ts';
import { formatDate } from '../../lib/users.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { useCan, useReadOnlyOrganisation } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import { Bell, Plus } from '../../ui/icons.ts';
import {
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  StatusPill,
  Truncate,
  useToast,
  VisuallyHidden,
  type DataTableColumn,
  type StatusTone,
} from '../../ui/index.ts';
import { elementByTestId, rowByTestId, useRowFocusReturn } from '../shared/index.ts';
import { AddAlertAddressDialog } from './AddAlertAddressDialog.tsx';
import './settings.css';

const STATUS: { readonly [K in AlertRecipientStatus]: { label: string; tone: StatusTone } } = {
  waiting: { label: 'Waiting for confirmation', tone: 'warn' },
  confirmed: { label: 'Confirmed', tone: 'ok' },
  expired: { label: 'Expired: remove and add again', tone: 'neutral' },
};

/** An expired address while the organisation is read-only: it can be removed, but not added again. */
const EXPIRED_WHILE_READ_ONLY = 'Expired';

/**
 * Settings → Alerts (docs/portal-v2/stage-c-alerts.md section 6): the organisation's alert
 * addresses. Every screen alert goes to every confirmed address. Needs `alerts.manage`.
 */
export function AlertsPage() {
  const load = useCallback((signal: AbortSignal) => api.listAlertRecipients(signal), []);
  const { state, reload } = useLoad<AlertRecipientDto[]>(load);
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<AlertRecipientDto | null>(null);
  // The page needs alerts.manage (its guard); adding an address is a change, which a read-only
  // organisation may not make, while removing one is allowed (licence spec 6.1;
  // MIXED_KEY_REMOVALS['alerts.manage']).
  const canAdd = useCan('alerts.manage');
  const readOnlyOrganisation = useReadOnlyOrganisation();

  const addButton = (size: 'md' | 'lg') =>
    canAdd ? (
      <Button
        variant="primary"
        size={size}
        icon={Plus}
        onClick={() => {
          setAdding(true);
        }}
        data-testid="settings-alerts-add"
      >
        Add address
      </Button>
    ) : undefined;

  const columns: readonly DataTableColumn<AlertRecipientDto>[] = [
    {
      id: 'email',
      header: 'Address',
      grow: true,
      // A block box, so the address is held to the cell's width: cut on one line, or on a phone
      // broken over lines (settings.css). Left inline, an address has no space to break at, and
      // in a phone's 112 px column it was drawn over Status.
      cell: (recipient) => (
        <Truncate as="div" translate="no" className="tx-settings-alerts__address">
          {recipient.email}
        </Truncate>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      width: '260px',
      cell: (recipient) => (
        <StatusPill tone={STATUS[recipient.status].tone}>
          {recipient.status === 'expired' && readOnlyOrganisation
            ? EXPIRED_WHILE_READ_ONLY
            : STATUS[recipient.status].label}
        </StatusPill>
      ),
    },
    {
      id: 'added',
      header: 'Added',
      numeric: true,
      width: '120px',
      priority: 2,
      cell: (recipient) => formatDate(recipient.createdAt),
    },
  ];

  const removeButton = (recipient: AlertRecipientDto) => (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        setRemoveTarget(recipient);
      }}
      data-testid="settings-alerts-row-remove"
    >
      Remove
      <VisuallyHidden> {recipient.email}</VisuallyHidden>
    </Button>
  );

  let body;
  if (state.status === 'error') {
    body = (
      <ErrorNotice
        error={state.error}
        title="The alert addresses could not be loaded"
        onRetry={reload}
      />
    );
  } else if (state.status === 'ready' && state.data.length === 0) {
    body = (
      <Card flush>
        <EmptyState icon={Bell} title="No alert addresses yet" action={addButton('lg')} level={2}>
          {guidanceText(ALERT_ADDRESSES_EMPTY, canAdd)}
        </EmptyState>
      </Card>
    );
  } else {
    // shortcut: not paged or searched; the list holds at most MAX_ALERT_RECIPIENTS (20).
    body = (
      <>
        <div className="tx-toolbar">
          <p className="tx-toolbar__count" aria-live="polite" data-testid="settings-alerts-count">
            {state.status === 'ready'
              ? `${state.data.length} of ${MAX_ALERT_RECIPIENTS} addresses`
              : ''}
          </p>
          <div className="tx-toolbar__end">
            {/* Only once the list is known: an empty list swaps this toolbar for the empty
                state's own button, and a press on this one, focused while loading, would land
                on nothing. */}
            {state.status === 'ready' && addButton('md')}
          </div>
        </div>
        <DataTable
          caption="Alert addresses"
          columns={columns}
          rows={state.status === 'ready' ? state.data : []}
          rowId={(recipient) => recipient.id}
          rowActions={removeButton}
          loading={state.status === 'loading'}
          loadingRows={2}
          rowTestId={(recipient) => `settings-alerts-row-${recipient.id}`}
          density="compact"
        />
      </>
    );
  }

  return (
    <Page title="Alerts" back={{ to: '/settings', label: 'Settings' }}>
      <div className="tx-stack" data-testid="settings-alerts-page">
        <p className="tx-page-intro">
          Every screen alert goes to every confirmed address here. An address receives nothing until
          its owner opens the link in the confirmation e-mail. When to e-mail is set on each
          screen’s Alerts tab.
        </p>
        {state.status === 'ready' && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The alert addresses could not be refreshed"
            onRetry={reload}
          />
        )}
        {body}
      </div>
      <AddAlertAddressDialog
        open={adding}
        onClose={() => {
          setAdding(false);
        }}
        onSaved={reload}
      />
      <RemoveAddressDialog
        recipient={removeTarget}
        order={state.status === 'ready' ? state.data.map((r) => r.id) : []}
        onClose={() => {
          setRemoveTarget(null);
        }}
        onRemoved={reload}
      />
    </Page>
  );
}

/**
 * What the remove dialog says when it did not go through. After a lost answer the list is read
 * again; removing again is harmless, since an address already gone is answered "not found" and
 * the dialog then says it was already removed.
 */
const REMOVE_WORDS: WriteErrorWords = {
  refused: 'The address was not removed',
  unconfirmed: 'The removal could not be confirmed',
  reread:
    'The list is read again. Removing it again is safe: an address already removed is said to be so.',
};

export function RemoveAddressDialog({
  recipient,
  order,
  onClose,
  onRemoved,
}: {
  readonly recipient: AlertRecipientDto | null;
  /** The ids of the rows on view, in the order shown, for the focus after a removal. */
  readonly order: readonly string[];
  readonly onClose: () => void;
  /** The list is out of date: after a removal, or an answer that says it may be. */
  readonly onRemoved: () => void;
}) {
  const toast = useToast();
  const readOnlyOrganisation = useReadOnlyOrganisation();
  // Once the removed row is gone: the next row's Remove button, else the previous row's, else
  // "Add address" (ui/README.md, Dialog accessibility).
  const returnFocus = useRowFocusReturn(
    recipient !== null,
    recipient === null ? [] : [recipient.id],
    {
      mode: 'row',
      order,
      row: rowByTestId('settings-alerts-row-'),
      primary: elementByTestId('settings-alerts-add'),
      button: '[data-testid="settings-alerts-row-remove"]',
    },
  );
  // The address as it was when the dialog opened; it stays while the dialog fades out.
  const [shown, setShown] = useState(recipient);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [previous, setPrevious] = useState(recipient);
  if (recipient !== previous) {
    setPrevious(recipient);
    if (recipient !== null) {
      setShown(recipient);
      setBusy(false);
      setFailure(null);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.removeAlertRecipient(target.id).then(
      () => {
        setBusy(false);
        onRemoved();
        onClose();
        toast.success(`${target.email} removed from the alert list`);
      },
      (reason: unknown) => {
        setBusy(false);
        // Already gone (removed meanwhile, or by an earlier try whose answer was lost): what
        // was wanted has happened, so say that rather than an error.
        if (isApiRequestError(reason) && reason.status === 404) {
          onRemoved();
          onClose();
          toast.info(`${target.email} was already removed`);
          return;
        }
        const next = writeFailureOf(reason);
        setFailure(next);
        // Perhaps removed by this request: read the list again.
        if (next.kind === 'unconfirmed') onRemoved();
      },
    );
  };

  return (
    <ConfirmDialog
      open={recipient !== null}
      title="Remove this address?"
      confirmLabel="Remove address"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="settings-alerts-remove-dialog"
      returnFocus={returnFocus}
    >
      <p>
        <strong translate="no">{shown?.email}</strong> will receive no more screen alerts.{' '}
        {guidanceText(ALERT_ADDRESS_BACK, true, readOnlyOrganisation)}
      </p>
      <WriteErrorNotice failure={failure} {...REMOVE_WORDS} />
    </ConfirmDialog>
  );
}

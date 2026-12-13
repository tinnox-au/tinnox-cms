import type { EmergencyDetail, EmergencySummary } from '@tinnox/contracts';
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { endsAtLabel, reportedLine, scopeLabel, statusLabel } from '../../lib/emergency.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { memberLabel } from '../../lib/users.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import { Megaphone, RefreshCw } from '../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Card,
  DataTable,
  EmptyState,
  ErrorNotice,
  Fact,
  Facts,
  IconButton,
  Skeleton,
  VisuallyHidden,
  type DataTableColumn,
} from '../../ui/index.ts';
import { useNow } from '../shared/index.ts';
import { ClearEmergencyDialog } from './ClearEmergencyDialog.tsx';
import { senderLabel } from './EmergencyBanner.tsx';
import { useEmergency } from './useEmergency.ts';
import { MessagePreview, ScreenStatusTable, SendEmergencyButton, SeverityLabel } from './parts.tsx';

/** While a message is up its screens are read again this often; an ended one is not. */
const ACTIVE_REFRESH_MS = 10_000;

/**
 * Emergency messages (stage-c-emergency.md sections 6 and 10): every member sees the messages
 * that are up, each with a row per screen saying what its player reported, and the recent ones
 * with who sent and cleared them. `?message=<id>` shows one message. Holders of
 * `emergency.trigger` also send and clear from here.
 */
export function EmergencyPage() {
  const [params] = useSearchParams();
  const selected = params.get('message');
  const { list, error, reload } = useEmergency();

  let body;
  if (selected !== null) {
    body = <MessageDetail key={selected} id={selected} onChanged={reload} />;
  } else if (list === null && error !== null) {
    body = (
      <ErrorNotice
        error={error}
        title="The emergency messages could not be loaded"
        onRetry={reload}
      />
    );
  } else if (list === null) {
    body = <Skeleton height="160px" />;
  } else {
    body = (
      <>
        {error !== null && (
          <ErrorNotice
            error={error}
            title="The emergency messages could not be refreshed"
            onRetry={reload}
          />
        )}
        {list.active.length === 0 ? (
          <Card flush>
            <EmptyState icon={Megaphone} title="No emergency message is up" level={2}>
              When one is sent, every page shows a banner and this page lists what each screen’s
              player reports.
            </EmptyState>
          </Card>
        ) : (
          list.active.map((message) => (
            <MessageDetail key={message.id} id={message.id} onChanged={reload} />
          ))
        )}
        <RecentMessages messages={list.recent} />
      </>
    );
  }

  return (
    <Page
      title="Emergency messages"
      back={selected !== null ? { to: '/emergency', label: 'All emergency messages' } : undefined}
      actions={
        <>
          <IconButton icon={RefreshCw} label="Refresh" onClick={reload} />
          <SendEmergencyButton />
        </>
      }
    >
      <div className="tx-stack" data-testid="emergency-page">
        <p className="tx-page-intro">
          What each screen shows is what its player reported: the player software’s word, not proof
          that a panel is lit or that anyone read it.
        </p>
        <div className="tx-stack tx-stack--loose">{body}</div>
      </div>
    </Page>
  );
}

/** One message: its text, who sent it, when it ends or ended, and its screens. */
function MessageDetail({ id, onChanged }: { readonly id: string; readonly onChanged: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.getEmergencyMessage(id, signal), [id]);
  const poll = useCallback(
    (detail: EmergencyDetail) => (detail.message.status === 'active' ? ACTIVE_REFRESH_MS : null),
    [],
  );
  const { state, reload } = useLoad(load, poll);
  const canClear = useCan('emergency.trigger');
  const [clearing, setClearing] = useState<EmergencySummary | null>(null);
  const now = useNow(state.status === 'ready' && state.data.message.status === 'active');
  const titleId = `emergency-detail-${id}`;

  if (state.status === 'error') {
    return (
      <ErrorNotice
        error={state.error}
        title="This emergency message could not be loaded"
        onRetry={reload}
      />
    );
  }
  if (state.status === 'loading') {
    return (
      <Card className="tx-emergency-detail">
        <div className="tx-stack">
          <Skeleton height="120px" />
          <ScreenStatusTable rows={[]} loading caption="Screens" />
        </div>
      </Card>
    );
  }
  const { message, screens } = state.data;
  const active = message.status === 'active';
  return (
    <Card
      as="section"
      className="tx-emergency-detail"
      aria-labelledby={titleId}
      data-testid={`emergency-detail-${message.id}`}
    >
      <div className="tx-stack">
        <div className="tx-emergency-detail__head">
          <h2
            id={titleId}
            tabIndex={-1}
            className="tx-emergency-detail__title"
            data-emergency-heading
          >
            <SeverityLabel severity={message.severity} />
            <span>{statusLabel(message)}</span>
          </h2>
          {active && canClear && (
            <Button
              variant="danger"
              onClick={() => {
                setClearing(message);
              }}
              data-testid="emergency-detail-clear"
            >
              Clear now
            </Button>
          )}
        </div>
        {state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The screens could not be refreshed"
            onRetry={reload}
          />
        )}
        <MessagePreview severity={message.severity} content={message.content} label="The message" />
        <Facts>
          <Fact label="Sent by">{senderLabel(message)}</Fact>
          <Fact label="Sent">{formatTimestamp(message.createdAt)}</Fact>
          {message.status === 'cleared' && message.clearedAt !== null ? (
            <Fact label="Cleared">
              {formatTimestamp(message.clearedAt)}
              {message.clearedBy !== null && ` by ${memberLabel(message.clearedBy)}`}
            </Fact>
          ) : (
            <Fact label={active ? 'Ends' : 'Expired'}>
              {active ? endsAtLabel(message.expiresAt, now) : formatTimestamp(message.expiresAt)}
            </Fact>
          )}
          <Fact label="Screens">{scopeLabel(message.scope, message.screenCount)}</Fact>
        </Facts>
        <p className="tx-emergency-detail__summary" data-testid="emergency-detail-summary">
          {reportedLine(message)}.
        </p>
        <ScreenStatusTable
          rows={screens}
          loading={false}
          caption={`Screens of this message and what their players reported`}
        />
      </div>
      <ClearEmergencyDialog
        message={clearing}
        onClose={() => {
          setClearing(null);
        }}
        onCleared={() => {
          reload();
          onChanged();
        }}
        // The button goes once the message has ended: focus its heading. On the list the message
        // itself moves to the recent ones: then the next message up, else the recent list.
        returnFocus={() =>
          document.getElementById(titleId) ??
          document.querySelector<HTMLElement>('[data-emergency-heading]') ??
          document.getElementById('emergency-recent-title')
        }
      />
    </Card>
  );
}

/** The ended messages, newest first, with who sent and who cleared them. */
function RecentMessages({ messages }: { readonly messages: readonly EmergencySummary[] }) {
  const columns: readonly DataTableColumn<EmergencySummary>[] = [
    {
      id: 'message',
      header: 'Message',
      grow: true,
      cell: (message) => (
        <span className="tx-emergency-recent__message">
          <SeverityLabel severity={message.severity} />
          <span title={message.content.heading}>{message.content.heading}</span>
        </span>
      ),
    },
    {
      id: 'sent',
      header: 'Sent',
      width: '220px',
      priority: 2,
      cell: (message) => `${formatTimestamp(message.createdAt)} by ${senderLabel(message)}`,
    },
    {
      id: 'ended',
      header: 'Ended',
      width: '220px',
      cell: (message) =>
        message.status === 'cleared' && message.clearedAt !== null
          ? `Cleared ${formatTimestamp(message.clearedAt)}${message.clearedBy === null ? '' : ` by ${memberLabel(message.clearedBy)}`}`
          : `Expired ${formatTimestamp(message.expiresAt)}`,
    },
    {
      id: 'reported',
      header: 'Players reported',
      width: '200px',
      priority: 3,
      cell: reportedLine,
    },
  ];
  return (
    <Card
      as="section"
      flush
      className="tx-emergency-recent"
      aria-labelledby="emergency-recent-title"
    >
      <div className="tx-card__head">
        <h2 id="emergency-recent-title" tabIndex={-1} className="tx-emergency-section-title">
          Recent messages
        </h2>
      </div>
      {messages.length === 0 ? (
        <p className="tx-muted tx-card__note">No message has ended yet.</p>
      ) : (
        <DataTable
          caption="Recent emergency messages"
          columns={columns}
          rows={messages}
          rowId={(message) => message.id}
          rowActions={(message) => (
            <ButtonLink
              size="sm"
              variant="ghost"
              to={`/emergency?message=${encodeURIComponent(message.id)}`}
            >
              Screens
              <VisuallyHidden> of {message.content.heading}</VisuallyHidden>
            </ButtonLink>
          )}
          rowTestId={(message) => `emergency-recent-${message.id}`}
          density="compact"
        />
      )}
    </Card>
  );
}

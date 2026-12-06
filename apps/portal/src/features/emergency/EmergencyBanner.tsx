import type { EmergencySummary } from '@tinnox/contracts';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  EMERGENCY_SEVERITY_LABELS,
  endsAtLabel,
  reportedLine,
  SEVERITY_TONE,
} from '../../lib/emergency.ts';
import { memberLabel } from '../../lib/users.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Banner, Button, ButtonLink, VisuallyHidden } from '../../ui/index.ts';
import { rowByTestId, useNow, useRowFocusReturn } from '../shared/index.ts';
import { ClearEmergencyDialog } from './ClearEmergencyDialog.tsx';
import { useEmergency } from './useEmergency.ts';
import { SEVERITY_ICON } from './parts.tsx';

/** The sender as every member may read it (section 3); never an e-mail address. */
export function senderLabel(message: EmergencySummary): string {
  return message.createdBy === null
    ? 'someone no longer in the organisation'
    : memberLabel(message.createdBy);
}

/**
 * The banner across every page while a message is active (section 10), for every member: the
 * severity's word and shape, the heading, who sent it, when it ends and on how many screens the
 * players reported showing it, with "View status" and, for holders of `emergency.trigger` only,
 * "Clear now". The status page shows the same itself, so the banner stays off there.
 */
export function EmergencyBanner() {
  const { active, reload } = useEmergency();
  const { pathname } = useLocation();
  const canClear = useCan('emergency.trigger');
  const now = useNow(active.length > 0);
  const [clearing, setClearing] = useState<EmergencySummary | null>(null);
  // Once the cleared message's banner is gone: the next one's "Clear now", else the page.
  const returnFocus = useRowFocusReturn(clearing !== null, clearing === null ? [] : [clearing.id], {
    mode: 'row',
    order: active.map((message) => message.id),
    row: rowByTestId('emergency-banner-'),
    primary: () => null,
    button: '[data-testid="emergency-clear"]',
  });

  const shown = active.length > 0 && pathname !== '/emergency';
  return (
    <>
      {shown && (
        <section className="tx-emergency-banner" aria-label="Active emergency messages">
          {active.map((message) => (
            <div key={message.id} data-testid={`emergency-banner-${message.id}`}>
              <Banner
                tone={SEVERITY_TONE[message.severity]}
                icon={SEVERITY_ICON[message.severity]}
                title={`${EMERGENCY_SEVERITY_LABELS[message.severity]} message active: ${message.content.heading}`}
                actions={
                  <>
                    <ButtonLink
                      size="sm"
                      to={`/emergency?message=${encodeURIComponent(message.id)}`}
                      data-testid="emergency-banner-status"
                    >
                      View status
                      <VisuallyHidden> of {message.content.heading}</VisuallyHidden>
                    </ButtonLink>
                    {canClear && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          setClearing(message);
                        }}
                        data-testid="emergency-clear"
                      >
                        Clear now
                        <VisuallyHidden> {message.content.heading}</VisuallyHidden>
                      </Button>
                    )}
                  </>
                }
              >
                <p>
                  Sent by {senderLabel(message)}. Ends at {endsAtLabel(message.expiresAt, now)}.{' '}
                  {reportedLine(message)}.
                </p>
              </Banner>
            </div>
          ))}
        </section>
      )}
      <ClearEmergencyDialog
        message={clearing}
        onClose={() => {
          setClearing(null);
        }}
        onCleared={reload}
        returnFocus={returnFocus}
      />
    </>
  );
}

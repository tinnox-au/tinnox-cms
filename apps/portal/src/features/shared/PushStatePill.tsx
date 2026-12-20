import type { PushState } from '@tinnox/contracts';
import { PARKED_PUSH_PRESENTATION, presentPushState } from '../../lib/screenStatusPush.ts';
import { cx, StatusPill } from '../../ui/index.ts';
import './shared.css';

export interface PushStatePillProps {
  /** `state` of a row of `api.getPushPlan()`. */
  readonly state: PushState;
  /**
   * The row is blocked only because its screen is parked (`isParkedPlanRow`): the pill reads
   * "Parked" in the warning tone instead of "Blocked".
   */
  readonly parked?: boolean;
  /** Default `shared-push-state`. */
  readonly testId?: string;
  readonly className?: string;
}

/**
 * Where a screen stands between what is assigned to it and what it was last given:
 * Nothing assigned, Not pushed yet, Changes waiting, Up to date, Blocked or Parked. "Up to date" is
 * neutral on purpose: it is about what was pushed, not about what the player reports.
 */
export function PushStatePill({
  state,
  parked = false,
  testId = 'shared-push-state',
  className,
}: PushStatePillProps) {
  const presentation =
    parked && state === 'blocked' ? PARKED_PUSH_PRESENTATION : presentPushState(state);
  return (
    <span
      className={cx('tx-shared-push', className)}
      data-testid={testId}
      data-state={state}
      data-parked={parked && state === 'blocked' ? 'true' : undefined}
    >
      <StatusPill tone={presentation.tone}>{presentation.label}</StatusPill>
    </span>
  );
}

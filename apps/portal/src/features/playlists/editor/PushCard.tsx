import type { PlaylistDto } from '@tinnox/contracts';
import { Link } from 'react-router-dom';
import { isParkedPlanRow, pushIssueText } from '../../../lib/screenStatusPush.ts';
import { formatTimestamp } from '../../../lib/format.ts';
import { pushSummary, rowsWithContent } from '../../../lib/playlistEditor.ts';
import { Card, CardHeader, ErrorNotice, Skeleton, SkeletonGroup } from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { AssignAndPush, AssignAndPushPicker } from '../../shared/AssignAndPush.tsx';
import { PushStatePill } from '../../shared/index.ts';
import type { AssignForm } from '../../shared/useAssignToScreens.ts';
import './playlistEditor.css';

export interface PushCardProps {
  /** The playlist as last saved: assigning and pushing act on it, not on the draft. */
  readonly playlist: PlaylistDto;
  readonly dirty: boolean;
  /** The choice of screens and its save, kept by the page (`useAssignToScreens`). */
  readonly assign: AssignForm;
}

/**
 * The screens that have this playlist assigned directly (not through a schedule or a layout),
 * with where each stands between what is assigned and what it was last given (`GET /api/push`,
 * read through `usePush`), then "Push this playlist" (`AssignAndPush`). For a role without it,
 * the card is the list alone.
 */
export function PushCard({ playlist, dirty, assign }: PushCardProps) {
  const push = usePush();
  const rows = rowsWithContent(push.plan, { kind: 'playlist', id: playlist.id });
  const planKnown = push.plan !== null;
  const item = { id: playlist.id, name: playlist.name, itemCount: playlist.items.length };

  return (
    <Card
      as="section"
      aria-labelledby="tx-playlist-editor-push"
      className="tx-playlist-editor-push"
      data-testid="playlist-editor-push"
    >
      <CardHeader
        id="tx-playlist-editor-push"
        title="Push"
        size="title"
        description={
          planKnown ? (
            <span data-testid="playlist-editor-push-summary">{pushSummary(rows)}</span>
          ) : push.planError === null ? (
            'Checking which screens have this playlist.'
          ) : undefined
        }
      />

      <div className="tx-playlist-editor-push__body">
        {!planKnown && push.planError === null && (
          <SkeletonGroup label="Loading screens" className="tx-stack tx-stack--tight">
            <Skeleton variant="block" height="44px" />
            <Skeleton variant="block" height="44px" />
          </SkeletonGroup>
        )}
        {push.planError !== null && (
          <ErrorNotice
            error={push.planError}
            title={
              planKnown
                ? 'The push state could not be refreshed'
                : 'The push state could not be loaded'
            }
            onRetry={push.refresh}
          />
        )}

        {planKnown && rows.length > 0 && (
          <ul className="tx-playlist-editor-push__list" aria-label="Screens with this playlist">
            {rows.map((row) => (
              <li
                key={row.display.id}
                className="tx-playlist-editor-push__row"
                data-state={row.state}
                data-parked={isParkedPlanRow(row) || undefined}
                data-testid={`playlist-editor-push-row-${row.display.id}`}
              >
                <span className="tx-playlist-editor-push__text">
                  <Link
                    className="tx-playlist-editor-push__name tx-break"
                    to={`/screens/${row.display.id}`}
                  >
                    {row.display.name}
                  </Link>
                  <span className="tx-playlist-editor-push__meta">
                    {row.lastPushedAt === null
                      ? 'Never pushed'
                      : `Last pushed ${formatTimestamp(row.lastPushedAt)}`}
                  </span>
                </span>
                <span className="tx-playlist-editor-push__state">
                  <PushStatePill state={row.state} parked={isParkedPlanRow(row)} />
                </span>
                {row.state === 'blocked' && row.issues.length > 0 && (
                  <ul className="tx-playlist-editor-push__issues">
                    {row.issues.map((issue, index) => (
                      <li key={index}>
                        {pushIssueText(issue)} <span className="tx-code">{issue.code}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}

        <AssignAndPush
          kind="playlist"
          item={item}
          dirty={dirty}
          assign={assign}
          testId="playlist-editor"
        />
      </div>

      <AssignAndPushPicker
        kind="playlist"
        item={item}
        assign={assign}
        testId="playlist-editor-assign-picker"
      />
    </Card>
  );
}

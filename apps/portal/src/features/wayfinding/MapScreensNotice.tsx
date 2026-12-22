import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { olderScreensSentence, SCREENS_KEEP_NOTE } from '../../lib/wayfindingApps.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Banner, Button } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import './wayfinding.css';

export interface MapScreensNoticeProps {
  readonly mapId: string;
  /** The map's published version: a publish or a withdrawal reads the screens again. */
  readonly publishedVersionId: string | null;
}

/**
 * On a map's page: how many screens show an older version of the map, named up to the first few,
 * with the way to the push (CMS-117, step 3.4; decision DEC-33: a publish never changes a screen
 * by itself). It is drawn only while some screen does; a failed read says nothing, since this is
 * a convenience on top of the page and the page's own reads say what went wrong.
 */
export function MapScreensNotice({ mapId, publishedVersionId }: MapScreensNoticeProps) {
  const canPush = useCan('push.publish');
  const push = usePush();
  const load = useCallback(
    async (signal: AbortSignal) => {
      // Read again when the map's published version changes (publish, withdraw).
      void publishedVersionId;
      return api.getWayfindingMapScreens(mapId, signal);
    },
    [mapId, publishedVersionId],
  );
  const { state } = useLoad(load);
  if (state.status !== 'ready' || state.data.older === 0) return null;
  const { older, olderScreens } = state.data;
  const more = older - olderScreens.length;
  return (
    <Banner
      tone="warn"
      live="polite"
      actions={
        canPush ? (
          <Button
            size="sm"
            onClick={() => {
              // Only the screens named, when they are all of them; else every screen is listed.
              push.openPush(more === 0 ? { only: olderScreens.map((screen) => screen.id) } : {});
            }}
            data-testid="wayfinding-older-screens-push"
          >
            Review and push
          </Button>
        ) : undefined
      }
    >
      <div data-testid="wayfinding-older-screens">
        <p>
          <strong>{olderScreensSentence(older)}</strong>
        </p>
        <ul className="tx-wf-older-screens">
          {olderScreens.map((screen) => (
            <li key={screen.id}>
              <Link to={`/screens/${screen.id}`}>{screen.name}</Link>
            </li>
          ))}
        </ul>
        {more > 0 && <p>and {String(more)} more</p>}
        <p>{SCREENS_KEEP_NOTE} Push them to show the version published now.</p>
      </div>
    </Banner>
  );
}

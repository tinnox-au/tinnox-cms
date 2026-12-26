import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { screensNoticeWords } from '../../lib/wayfindingApps.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import { Banner, Button } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import './wayfinding.css';

export interface MapScreensNoticeProps {
  readonly mapId: string;
  /** The map's published version: a publish or a withdrawal reads the screens again. */
  readonly publishedVersionId: string | null;
}

/**
 * On a map's page: how many screens have been given a version of the map that is not the
 * published one, named up to the first few, with the way to the push (CMS-117, step 3.4;
 * decision DEC-33: a publish never changes a screen by itself). The read judges the publication
 * a screen was given, not what its player reports, so the words say "given". A map with nothing
 * published, and a switched-off wayfinding, offer no push, which would be refused. It is drawn
 * only while some screen is concerned; a failed read says nothing, the first one or a later one,
 * since this is a convenience on top of the page and the page's own reads say what went wrong.
 * It is read again when the push plan changes (a push has been made, or something else changed
 * what is waiting).
 */
export function MapScreensNotice({ mapId, publishedVersionId }: MapScreensNoticeProps) {
  const canPush = useCan('push.publish');
  const { features, licence } = useSession();
  const on = features.wayfinding;
  const push = usePush();
  const { plan } = push;
  const load = useCallback(
    async (signal: AbortSignal) => {
      // Read again when the map's published version or the push plan changes.
      void publishedVersionId;
      void plan;
      return api.getWayfindingMapScreens(mapId, signal);
    },
    [mapId, publishedVersionId, plan],
  );
  const { state } = useLoad(load);
  // After a failed read the last answer is of another plan or version: it is not said as fact.
  if (state.status !== 'ready' || state.refreshError !== null || state.data.older === 0) {
    return null;
  }
  const { older, olderScreens } = state.data;
  const more = older - olderScreens.length;
  const words = screensNoticeWords(older, publishedVersionId !== null, on, canPush, licence.held);
  return (
    <Banner
      tone="warn"
      live="polite"
      actions={
        canPush && words.canPush ? (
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
          <strong>{words.sentence}</strong>
        </p>
        <ul className="tx-wf-older-screens">
          {olderScreens.map((screen) => (
            <li key={screen.id}>
              <Link to={`/screens/${screen.id}`}>{screen.name}</Link>
            </li>
          ))}
        </ul>
        {more > 0 && <p>and {String(more)} more</p>}
        <p>{words.tail}</p>
      </div>
    </Banner>
  );
}

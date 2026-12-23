import { useCallback, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { NOTHING_TO_SAVE } from '../../hooks/useDraftSave.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { guidanceText, MAP_NO_VERSIONS } from '../../lib/guidance.ts';
import { mediaLoadProblem } from '../../lib/mediaDetailState.ts';
import { WAYFINDING_OFF } from '../../lib/wayfinding.ts';
import { openVersion, startingVersions } from '../../lib/wayfindingPlaces.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { ArrowLeft, MapPinned } from '../../ui/icons.ts';
import {
  Banner,
  ButtonLink,
  Card,
  EmptyState,
  ErrorNotice,
  Skeleton,
  SkeletonGroup,
} from '../../ui/index.ts';
import { PlaceEditor } from './PlaceEditor.tsx';

const MAPS = { to: '/apps/wayfinding', label: 'Wayfinding' } as const;

/**
 * The page of a map's place editor (step 5.1). Its guard asks for `map.write`
 * (routes.manifest.ts), because the document it reads holds the hidden places too, which the API
 * gives to nobody else. It loads what the editor needs together and keeps the frame meanwhile.
 */
export function WayfindingPlacesPage() {
  const { id = '' } = useParams();
  // Once, when the page opens: switched off later, the API refuses a save and says why, and the
  // changes stay here.
  const { wayfinding } = useSession().features;
  const [on] = useState(wayfinding);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [map, versions, links, apps] = await Promise.all([
        api.getWayfindingMap(id, signal),
        api.listWayfindingVersions(id, signal),
        api.listWayfindingLinks(id, signal),
        api.listWayfindingApps(signal),
      ]);
      const { start } = startingVersions(versions);
      const opened =
        start === null || !on
          ? null
          : openVersion(
              start,
              versions.length,
              await api.getWayfindingVersionDocument(id, start.id, signal),
            );
      return { map, versions, links, apps, opened };
    },
    [id, on],
  );
  const { state, reload } = useLoad(load);

  if (state.status === 'loading') {
    return (
      <EditorPage title="Edit places" back={MAPS} drafts={NOTHING_TO_SAVE}>
        <SkeletonGroup label="Loading map" className="tx-editor">
          <Skeleton variant="block" height="480px" />
          <Skeleton variant="block" height="480px" />
        </SkeletonGroup>
      </EditorPage>
    );
  }

  if (state.status === 'error') {
    const refusal = isApiRequestError(state.error) ? state.error : null;
    return (
      <EditorPage
        title={mediaLoadProblem(refusal) === 'missing' ? 'Map not found' : 'Edit places'}
        back={MAPS}
        drafts={NOTHING_TO_SAVE}
      >
        {mediaLoadProblem(refusal) === 'missing' ? (
          <Card data-testid="places-missing">
            <EmptyState
              variant="inline"
              level={2}
              icon={MapPinned}
              title="This map could not be loaded"
              action={
                <ButtonLink variant="primary" to={MAPS.to} icon={ArrowLeft}>
                  Go to all maps
                </ButtonLink>
              }
            >
              It is not one of this organisation&rsquo;s maps. It may have been deleted, or the
              address may be wrong.
            </EmptyState>
          </Card>
        ) : (
          <ErrorNotice error={state.error} title="The map could not be loaded" onRetry={reload} />
        )}
      </EditorPage>
    );
  }

  const { map, versions, links, apps, opened } = state.data;
  if (opened === null) {
    return (
      <EditorPage
        title={`Edit places of ${map.name}`}
        back={{ to: `/apps/wayfinding/${encodeURIComponent(map.id)}`, label: map.name }}
        drafts={NOTHING_TO_SAVE}
      >
        <Banner tone="info" title={on ? 'Nothing to edit yet' : 'Wayfinding is not switched on'}>
          <p data-testid="places-nothing">
            {on ? guidanceText(MAP_NO_VERSIONS, true) : WAYFINDING_OFF}
          </p>
        </Banner>
      </EditorPage>
    );
  }
  return <PlaceEditor map={map} initial={opened} versions={versions} apps={apps} links={links} />;
}

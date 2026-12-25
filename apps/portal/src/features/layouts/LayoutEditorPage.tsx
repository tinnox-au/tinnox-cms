import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { useReread } from '../../hooks/useReread.ts';
import { mediaLoadProblem as detailLoadProblem } from '../../lib/mediaDetailState.ts';
import { NOTHING_TO_SAVE } from '../../hooks/useDraftSave.ts';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { ArrowLeft, LayoutTemplate } from '../../ui/icons.ts';
import {
  ButtonLink,
  Card,
  EmptyState,
  ErrorNotice,
  Skeleton,
  SkeletonGroup,
} from '../../ui/index.ts';
import { LayoutEditor, LAYOUTS_BACK } from './LayoutEditor.tsx';

const readPlaylists = (signal: AbortSignal) => api.listPlaylists(signal);

/**
 * The layout editor page: loads the layout and the playlists its selects list, and keeps the
 * frame while it does; the editor itself is `LayoutEditor.tsx`, mounted afresh for each
 * layout. The screens for "Preview on" are read by the editor, so a failure there never
 * keeps it from opening.
 */
export function LayoutEditorPage() {
  const { id = '' } = useParams();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [layout, playlists] = await Promise.all([
        api.getLayout(id, signal),
        api.listPlaylists(signal),
      ]);
      return { layout, playlists };
    },
    [id],
  );
  const { state, reload } = useLoad(load);
  // "Open playlist" opens a new tab: what was changed there shows once the person is back here.
  const [playlistsNow, setPlaylistsNow] = useState<readonly PortalPlaylistSummary[] | null>(null);
  const rereadPlaylists = useReread(readPlaylists, setPlaylistsNow);
  useEffect(() => {
    window.addEventListener('focus', rereadPlaylists);
    return () => {
      window.removeEventListener('focus', rereadPlaylists);
    };
  }, [rereadPlaylists]);

  if (state.status === 'ready') {
    return (
      <LayoutEditor
        key={state.data.layout.id}
        initial={state.data.layout}
        playlists={playlistsNow ?? state.data.playlists}
      />
    );
  }

  if (state.status === 'error') {
    const refusal = isApiRequestError(state.error) ? state.error : null;
    if (detailLoadProblem(refusal) === 'missing') {
      return (
        <EditorPage title="Layout not found" back={LAYOUTS_BACK} drafts={NOTHING_TO_SAVE}>
          <Card data-testid="layout-editor-missing">
            <EmptyState
              variant="inline"
              level={2}
              icon={LayoutTemplate}
              title="This layout could not be loaded"
              action={
                <ButtonLink variant="primary" to="/layouts" icon={ArrowLeft}>
                  Go to all layouts
                </ButtonLink>
              }
            >
              It is not one of this organisation&rsquo;s layouts. It may have been deleted, or the
              address may be wrong.
            </EmptyState>
          </Card>
        </EditorPage>
      );
    }
    return (
      <EditorPage title="Layout" back={LAYOUTS_BACK} drafts={NOTHING_TO_SAVE}>
        <ErrorNotice error={state.error} title="The layout could not be loaded" onRetry={reload} />
      </EditorPage>
    );
  }

  return (
    <EditorPage title="Layout" back={LAYOUTS_BACK} drafts={NOTHING_TO_SAVE}>
      <SkeletonGroup
        label="Loading layout"
        className="tx-editor tx-editor--even tx-layout-editor__columns"
      >
        <Skeleton variant="block" height="480px" />
        <Skeleton variant="block" height="480px" />
        <div className="tx-editor__full">
          <Skeleton variant="block" height="320px" />
        </div>
      </SkeletonGroup>
    </EditorPage>
  );
}

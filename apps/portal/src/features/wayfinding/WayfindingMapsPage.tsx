import type { WayfindingMapDto } from '@tinnox/contracts';
import { useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { guidanceText, WAYFINDING_MAPS_EMPTY } from '../../lib/guidance.ts';
import { modifiedLabel } from '../../lib/playlistsList.ts';
import {
  linkCount,
  mapCount,
  versionCount,
  WAYFINDING_INTRO,
  WAYFINDING_OFF,
} from '../../lib/wayfinding.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import { Ellipsis, MapPinned, Plus, RefreshCw, Trash } from '../../ui/icons.ts';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorNotice,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  NameCell,
  StatusPill,
  useToast,
  type DataTableColumn,
} from '../../ui/index.ts';
import { elementByTestId, rowByTestId } from '../shared/index.ts';
import { CreateMapDialog } from './CreateMapDialog.tsx';
import { DeleteMapDialog } from './DeleteMapDialog.tsx';
import { WayfindingAppsSection } from './WayfindingAppsSection.tsx';
import './wayfinding.css';

const loadMaps = (signal: AbortSignal) => api.listWayfindingMaps(signal);
const loadSites = (signal: AbortSignal) => api.listSites(signal);
const NO_MAPS: readonly WayfindingMapDto[] = [];

/**
 * Apps › Wayfinding (CMS-116; docs/wayfinding-plan.md section 6.2, decision W9): the
 * organisation's maps. Every member sees the list (`org.read`); creating and deleting a map need
 * `map.write`. While the organisation's wayfinding is switched off (`features.wayfinding`,
 * decision W16) the Apps page offers no way here; this page, opened by its address, says so and
 * offers no create, which would be refused, while maps already stored stay listed and can still
 * be deleted. An organisation has at most 50 maps (WAYFINDING_MAPS_PER_ORG_MAX), oldest first, so
 * the list has no search, sorting or pages.
 */
export function WayfindingMapsPage() {
  const session = useSession();
  const on = session.features.wayfinding;
  const canCreate = useCan('map.write') && on;
  // Deleting is a removal: allowed while read-only and while switched off (MIXED_KEY_REMOVALS).
  const canDelete = useCan('map.write', 'remove');
  const toast = useToast();
  const { state, reload } = useLoad(loadMaps);
  const sites = useLoad(loadSites);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WayfindingMapDto | null>(null);
  const [refreshFrom, setRefreshFrom] = useState<LoadState<WayfindingMapDto[]> | null>(null);

  const ready = state.status === 'ready';
  const loading = state.status === 'loading';
  const refreshing = refreshFrom !== null && refreshFrom === state;
  const maps = ready ? state.data : NO_MAPS;
  const siteNames = useMemo(
    () =>
      sites.state.status === 'ready'
        ? new Map(sites.state.data.map((site) => [site.id, site.name]))
        : null,
    [sites.state],
  );

  const refresh = () => {
    setRefreshFrom(state);
    reload();
  };

  const now = new Date();
  const columns: readonly DataTableColumn<WayfindingMapDto>[] = [
    {
      id: 'name',
      header: 'Name',
      grow: true,
      cell: (map) => (
        <NameCell
          name={map.name}
          to={`/apps/wayfinding/${map.id}`}
          meta={map.publicTitle}
          media={
            <span className="tx-wf-icon-tile">
              <Icon icon={MapPinned} />
            </span>
          }
        />
      ),
    },
    {
      id: 'status',
      header: 'Visitors',
      nowrap: true,
      cell: (map) =>
        map.publishedVersionId === null ? (
          <StatusPill tone="neutral">Not published</StatusPill>
        ) : (
          <StatusPill tone="ok">Published</StatusPill>
        ),
    },
    {
      id: 'site',
      header: 'Site',
      nowrap: true,
      priority: 3,
      cell: (map) =>
        map.siteId === null ? (
          <span className="tx-muted">No site</span>
        ) : (
          (siteNames?.get(map.siteId) ?? '')
        ),
    },
    {
      id: 'versions',
      header: 'Versions',
      nowrap: true,
      priority: 4,
      cell: (map) => versionCount(map.versionCount),
    },
    {
      id: 'links',
      header: 'Links',
      nowrap: true,
      priority: 2,
      cell: (map) => (
        <span className={map.activeLinkCount === 0 ? 'tx-muted' : undefined}>
          {linkCount(map.activeLinkCount)}
        </span>
      ),
    },
    {
      id: 'updated',
      header: 'Updated',
      numeric: true,
      priority: 4,
      cell: (map) => (
        <time dateTime={map.updatedAt} title={formatTimestamp(map.updatedAt)}>
          {modifiedLabel(map.updatedAt, now)}
        </time>
      ),
    },
  ];

  const rowMenu = (map: WayfindingMapDto) => (
    <Menu
      placement="bottom-end"
      trigger={(props) => (
        <IconButton
          {...props}
          icon={Ellipsis}
          label={`Actions for ${map.name}`}
          data-testid="wayfinding-row-menu"
        />
      )}
    >
      <MenuItem
        icon={Trash}
        tone="danger"
        onSelect={() => {
          setDeleteTarget(map);
        }}
      >
        Delete for good
      </MenuItem>
    </Menu>
  );

  const createButton = (size: 'md' | 'lg') => (
    <Button
      variant="primary"
      size={size}
      icon={Plus}
      onClick={() => {
        setCreating(true);
      }}
      data-testid="wayfinding-create"
    >
      Create map
    </Button>
  );

  const dialogs = (
    <>
      <CreateMapDialog
        open={creating}
        sites={sites.state}
        onReread={reload}
        onClose={() => {
          setCreating(false);
        }}
      />
      <DeleteMapDialog
        map={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onDeleted={(map) => {
          reload();
          toast.success(`${map.name} deleted`);
        }}
        onReread={reload}
        rowFocus={{
          mode: 'row',
          order: maps.map((map) => map.id),
          row: rowByTestId('wayfinding-row-'),
          primary: elementByTestId('wayfinding-create'),
        }}
      />
    </>
  );

  const back = { to: '/apps', label: 'Apps' };

  // Switched off with nothing stored: the sentence alone. A read that failed is said as such
  // below, since maps may be stored.
  if (!on && ready && maps.length === 0) {
    return (
      <Page title="Wayfinding" back={back}>
        <EmptyState icon={MapPinned} title="Wayfinding is not switched on">
          <span data-testid="wayfinding-off">{WAYFINDING_OFF}</span>
        </EmptyState>
        <WayfindingAppsSection maps={state} onRereadMaps={reload} />
        {dialogs}
      </Page>
    );
  }

  if (state.status === 'error') {
    return (
      <Page title="Wayfinding" back={back}>
        <ErrorNotice error={state.error} title="The maps could not be loaded" onRetry={reload} />
      </Page>
    );
  }

  if (ready && maps.length === 0) {
    return (
      <Page title="Wayfinding" back={back}>
        <div className="tx-stack" data-testid="wayfinding-empty">
          {state.refreshError !== null && (
            <ErrorNotice
              error={state.refreshError}
              title="The maps could not be refreshed"
              onRetry={refresh}
            />
          )}
          <EmptyState
            icon={MapPinned}
            title="No maps yet"
            action={canCreate ? createButton('lg') : undefined}
          >
            {guidanceText(WAYFINDING_MAPS_EMPTY, canCreate)}
          </EmptyState>
          <WayfindingAppsSection maps={state} onRereadMaps={reload} />
        </div>
        {dialogs}
      </Page>
    );
  }

  return (
    <Page title="Wayfinding" back={back} subtitle={ready ? mapCount(maps.length) : undefined}>
      <div className="tx-stack">
        {on ? (
          <p className="tx-page-intro">{WAYFINDING_INTRO}</p>
        ) : (
          <p className="tx-page-intro" data-testid="wayfinding-off">
            {WAYFINDING_OFF}
          </p>
        )}
        <div className="tx-filter-row">
          <div className="tx-filter-row__filters" />
          <div className="tx-filter-row__end">
            <IconButton
              icon={RefreshCw}
              label="Refresh"
              aria-disabled={refreshing || loading || undefined}
              aria-busy={refreshing || undefined}
              onClick={refresh}
              data-testid="wayfinding-refresh"
            />
            {canCreate && createButton('md')}
          </div>
        </div>

        {ready && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The maps could not be refreshed"
            onRetry={refresh}
          />
        )}

        <DataTable
          caption="Maps"
          columns={columns}
          rows={maps}
          rowId={(map) => map.id}
          rowActions={canDelete ? rowMenu : undefined}
          rowTestId={(map) => `wayfinding-row-${map.id}`}
          loading={loading || refreshing}
        />
        <WayfindingAppsSection maps={state} onRereadMaps={reload} />
      </div>
      {dialogs}
    </Page>
  );
}

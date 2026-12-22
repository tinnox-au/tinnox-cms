import type { WayfindingAppDto, WayfindingMapDto } from '@tinnox/contracts';
import { useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { usedInLabel } from '../../lib/apps.ts';
import { guidanceText, WAYFINDING_APPS_EMPTY } from '../../lib/guidance.ts';
import { facingName, WAYFINDING_APPS_INTRO, wayfindingAppCount } from '../../lib/wayfindingApps.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import { Ellipsis, MapPinned, Plus, SquarePen, Trash } from '../../ui/icons.ts';
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  ErrorNotice,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  NameCell,
  useToast,
  type DataTableColumn,
} from '../../ui/index.ts';
import { elementByTestId, rowByTestId } from '../shared/index.ts';
import { AddWayfindingAppDialog } from './AddWayfindingAppDialog.tsx';
import { DeleteWayfindingAppDialog } from './DeleteWayfindingAppDialog.tsx';
import { EditWayfindingAppDialog } from './EditWayfindingAppDialog.tsx';
import './wayfinding.css';

const loadApps = (signal: AbortSignal) => api.listWayfindingApps(signal);
const NO_APPS: readonly WayfindingAppDto[] = [];

export interface WayfindingAppsSectionProps {
  /** The organisation's maps, read by the page: the dialogs offer the published ones. */
  readonly maps: LoadState<readonly WayfindingMapDto[]>;
  /** Reads the maps again (the page's own read). */
  readonly onRereadMaps: () => void;
}

/**
 * The Wayfinding apps, under the maps on Apps › Wayfinding (CMS-117, step 3.4; plan section 6.5):
 * a map on a screen. Every member sees the list (`org.read`); adding and editing need
 * `content.write` and the organisation's switch (W16), deleting `content.delete`, which the API
 * takes while the switch is off. With the switch off and nothing stored the section is not
 * drawn: the page already says so.
 */
export function WayfindingAppsSection({ maps, onRereadMaps }: WayfindingAppsSectionProps) {
  const on = useSession().features.wayfinding;
  // The role alone chooses the sentences; the switch only hides the controls (W16).
  const mayWrite = useCan('content.write');
  const canWrite = mayWrite && on;
  const canDelete = useCan('content.delete');
  const toast = useToast();
  const { state, reload } = useLoad(loadApps);
  const [adding, setAdding] = useState(false);
  const [editTarget, setEditTarget] = useState<WayfindingAppDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WayfindingAppDto | null>(null);

  const ready = state.status === 'ready';
  const apps = ready ? state.data : NO_APPS;
  const mapById = useMemo(
    () => (maps.status === 'ready' ? new Map(maps.data.map((map) => [map.id, map])) : null),
    [maps],
  );

  const columns: readonly DataTableColumn<WayfindingAppDto>[] = [
    {
      id: 'name',
      header: 'Name',
      grow: true,
      cell: (app) => (
        <NameCell
          name={app.name}
          meta={app.description ?? undefined}
          media={
            <span className="tx-wf-icon-tile">
              <Icon icon={MapPinned} />
            </span>
          }
        />
      ),
    },
    {
      id: 'map',
      header: 'Map',
      priority: 2,
      cell: (app) => {
        if (mapById === null) return null;
        const map = mapById.get(app.mapId);
        if (map?.publishedVersionId !== null && map !== undefined) return map.name;
        return (
          <span className="tx-muted" data-testid="wayfinding-app-map-gone-cell">
            {map === undefined ? 'A map that was deleted' : `${map.name} (not published)`}
            {'. Cannot be edited until it names a published map.'}
          </span>
        );
      },
    },
    {
      id: 'facing',
      header: 'Facing',
      nowrap: true,
      priority: 4,
      cell: (app) => facingName(app.facingDegrees),
    },
    {
      id: 'code',
      header: 'Code',
      nowrap: true,
      priority: 4,
      cell: (app) => (
        <span className={app.linkId === null ? 'tx-muted' : undefined}>
          {app.linkId === null ? 'No code' : 'Code shown'}
        </span>
      ),
    },
    {
      id: 'used',
      header: 'Used in',
      nowrap: true,
      priority: 3,
      cell: (app) => (
        <span className={app.usageCount === 0 ? 'tx-muted' : undefined}>
          {usedInLabel(app.usageCount)}
        </span>
      ),
    },
  ];

  const rowMenu = (app: WayfindingAppDto) => (
    <Menu
      placement="bottom-end"
      trigger={(props) => (
        <IconButton
          {...props}
          icon={Ellipsis}
          label={`Actions for ${app.name}`}
          data-testid="wayfinding-app-menu"
        />
      )}
    >
      {canWrite && (
        <MenuItem
          icon={SquarePen}
          onSelect={() => {
            setEditTarget(app);
          }}
        >
          Edit
        </MenuItem>
      )}
      {canDelete && (
        <>
          {canWrite && <MenuSeparator />}
          <MenuItem
            icon={Trash}
            tone="danger"
            onSelect={() => {
              setDeleteTarget(app);
            }}
          >
            Delete
          </MenuItem>
        </>
      )}
    </Menu>
  );

  const addButton = (
    <Button
      size="sm"
      icon={Plus}
      onClick={() => {
        setAdding(true);
      }}
      data-testid="wayfinding-apps-add"
    >
      Add Wayfinding app
    </Button>
  );

  const dialogs = (
    <>
      {/* Always rendered, gated by their `open`: one already open stays if a refreshed session
          says the switch went off, so its draft and the server's refusal stay readable. */}
      <AddWayfindingAppDialog
        open={adding}
        maps={maps}
        onRereadMaps={onRereadMaps}
        onReread={reload}
        onClose={() => {
          setAdding(false);
        }}
        onAdded={reload}
      />
      <EditWayfindingAppDialog
        app={editTarget}
        maps={maps}
        onRereadMaps={onRereadMaps}
        onReread={reload}
        onClose={() => {
          setEditTarget(null);
        }}
        onSaved={reload}
      />
      <DeleteWayfindingAppDialog
        app={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onDeleted={(app) => {
          reload();
          toast.success(`${app.name} deleted`);
        }}
        onReread={reload}
        rowFocus={{
          mode: 'row',
          order: apps.map((app) => app.id),
          row: rowByTestId('wayfinding-app-row-'),
          primary: elementByTestId('wayfinding-apps-add'),
        }}
      />
    </>
  );

  if (!on && (state.status === 'loading' || (ready && apps.length === 0))) return dialogs;

  return (
    <Card as="section" flush aria-labelledby="wayfinding-apps-title" data-testid="wayfinding-apps">
      <CardHeader
        id="wayfinding-apps-title"
        title="Wayfinding apps"
        description={WAYFINDING_APPS_INTRO}
        actions={canWrite && ready ? addButton : undefined}
      />
      {state.status === 'error' ? (
        <ErrorNotice
          error={state.error}
          title="The Wayfinding apps could not be loaded"
          onRetry={reload}
        />
      ) : ready && apps.length === 0 ? (
        <p className="tx-wf-card-note" data-testid="wayfinding-apps-empty">
          {guidanceText(WAYFINDING_APPS_EMPTY, mayWrite)}
        </p>
      ) : (
        <>
          {ready && state.refreshError !== null && (
            <ErrorNotice
              error={state.refreshError}
              title="The Wayfinding apps could not be refreshed"
              onRetry={reload}
            />
          )}
          <DataTable
            caption={
              ready ? `Wayfinding apps, ${wayfindingAppCount(apps.length)}` : 'Wayfinding apps'
            }
            columns={columns}
            rows={apps}
            rowId={(app) => app.id}
            rowActions={canWrite || canDelete ? rowMenu : undefined}
            rowTestId={(app) => `wayfinding-app-row-${app.id}`}
            loading={state.status === 'loading'}
          />
        </>
      )}
      {dialogs}
    </Card>
  );
}

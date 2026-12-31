import type { LayoutDto } from '@tinnox/contracts';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { LAYOUTS_EMPTY } from '../../lib/guidance.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  DEFAULT_LAYOUT_SORT,
  filterLayoutList,
  LAYOUT_SORT_ACCESSORS,
  layoutSummaryParts,
} from '../../lib/layouts.ts';
import { countLabel, sortRows, type SortState } from '../../lib/listView.ts';
import { assignedScreensLabel, modifiedLabel } from '../../lib/playlistsList.ts';
import { pushThisLabel } from '../../lib/playlistsListActions.ts';
import { duplicatedWords } from '../../lib/writeFailure.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import {
  Copy,
  Ellipsis,
  LayoutTemplate,
  Monitor,
  Plus,
  RefreshCw,
  SearchX,
  Trash,
  Send,
} from '../../ui/icons.ts';
import {
  Button,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorNotice,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  NameCell,
  SearchField,
  Truncate,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import {
  EditMenuItem,
  elementByTestId,
  Guidance,
  rowByTestId,
  useDuplicate,
} from '../shared/index.ts';
import { AssignToScreens } from '../shared/AssignToScreens.tsx';
import { CreateLayoutDialog } from './CreateLayoutDialog.tsx';
import { DeleteLayoutDialog } from './DeleteLayoutDialog.tsx';
import { LayoutScheduleUse } from './LayoutScreens.tsx';
import './layouts.css';

const loadLayouts = (signal: AbortSignal) => api.listLayouts(signal);
const NO_LAYOUTS: readonly LayoutDto[] = [];

/**
 * The layouts list (docs/portal-v2/stage-b.md, slice 4, section 7): search, sorting in the
 * browser, per layout Edit, Push this layout, Duplicate and Delete, and "Create layout", which
 * asks for a name, a starting shape and a playlist for each zone, and opens the editor.
 */
// shortcut: no grid, bulk selection or pagination; add when an organisation has over 100 layouts.
export function LayoutsPage() {
  const toast = useToast();
  const canCreate = useCan('content.write');
  const canDelete = useCan('content.delete');
  const canAssign = useCan('screen.assign');
  const canPush = useCan('push.publish');
  const { state, reload } = useLoad(loadLayouts);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>(DEFAULT_LAYOUT_SORT);
  const [creating, setCreating] = useState(false);
  const [assignTarget, setAssignTarget] = useState<LayoutDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LayoutDto | null>(null);
  // The state a refresh was asked from; a new state, good or bad, ends the refresh.
  const [refreshFrom, setRefreshFrom] = useState<LoadState<LayoutDto[]> | null>(null);

  const ready = state.status === 'ready';
  const loading = state.status === 'loading';
  const refreshing = refreshFrom !== null && refreshFrom === state;
  const layouts = ready ? state.data : NO_LAYOUTS;
  const searching = query.trim() !== '';
  const rows = useMemo(
    () => sortRows(filterLayoutList(layouts, query), sort, LAYOUT_SORT_ACCESSORS),
    [layouts, query, sort],
  );

  const refresh = () => {
    setRefreshFrom(state);
    reload();
  };

  const duplication = useDuplicate<LayoutDto>({
    // The list may be older than the layout: the copy is of what is stored now.
    read: (layout) => api.getLayout(layout.id),
    copy: (layout) => api.duplicateLayout(layout),
    editorOf: (id) => `/layouts/${id}`,
    reread: reload,
  });

  const now = new Date();
  // Updated leaves first. Main zone and Zones leave together (priority 3): the name cell's second
  // line then repeats both. Screens stays longest: a phone keeps whether the layout is on a screen.
  const columns: readonly DataTableColumn<LayoutDto>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      grow: true,
      cell: (layout) => (
        <NameCell
          name={layout.name}
          to={`/layouts/${layout.id}`}
          media={
            <span className="tx-layout-icon-tile">
              <Icon icon={LayoutTemplate} />
            </span>
          }
          meta={layout.description ?? undefined}
          summary={layoutSummaryParts(layout)}
        />
      ),
    },
    {
      id: 'playlist',
      header: 'Main zone',
      sortable: true,
      priority: 3,
      cell: (layout) => {
        const main = layout.zones[0]?.playlist;
        return main === undefined ? null : (
          <Truncate as={Link} className="tx-layout-list__link" to={`/playlists/${main.id}`}>
            {main.name}
          </Truncate>
        );
      },
    },
    {
      id: 'zones',
      header: 'Zones',
      sortable: true,
      numeric: true,
      align: 'end',
      priority: 3,
      cell: (layout) => layout.zones.length,
    },
    {
      id: 'screens',
      header: 'Screens',
      sortable: true,
      nowrap: true,
      priority: 2,
      cell: (layout) => (
        <>
          <span className={layout.assignedDisplayCount === 0 ? 'tx-muted' : undefined}>
            {assignedScreensLabel(layout.assignedDisplayCount)}
          </span>
          <LayoutScheduleUse count={layout.scheduleCount} />
        </>
      ),
    },
    {
      id: 'updated',
      header: 'Updated',
      sortable: true,
      numeric: true,
      priority: 4,
      cell: (layout) => (
        <time dateTime={layout.updatedAt} title={formatTimestamp(layout.updatedAt)}>
          {modifiedLabel(layout.updatedAt, now)}
        </time>
      ),
    },
  ];

  const rowMenu = (layout: LayoutDto) => (
    <Menu
      placement="bottom-end"
      trigger={(props) => (
        <IconButton
          {...props}
          icon={Ellipsis}
          label={`Actions for ${layout.name}`}
          data-testid="layouts-row-menu"
        />
      )}
    >
      <EditMenuItem to={`/layouts/${layout.id}`} />
      {canAssign && (
        <MenuItem
          icon={canPush ? Send : Monitor}
          onSelect={() => {
            setAssignTarget(layout);
          }}
        >
          {pushThisLabel('layout', canPush)}
        </MenuItem>
      )}
      {canCreate && (
        <MenuItem
          icon={Copy}
          disabled={duplication.isDuplicating(layout)}
          onSelect={() => {
            duplication.duplicate(layout);
          }}
        >
          Duplicate
        </MenuItem>
      )}
      {canDelete && <MenuSeparator />}
      {canDelete && (
        <MenuItem
          icon={Trash}
          tone="danger"
          onSelect={() => {
            setDeleteTarget(layout);
          }}
        >
          Delete
        </MenuItem>
      )}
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
      data-testid="layouts-create"
    >
      Create layout
    </Button>
  );

  const dialogs = (
    <>
      <CreateLayoutDialog
        open={creating}
        onReread={reload}
        onClose={() => {
          setCreating(false);
        }}
      />
      <AssignToScreens
        kind="layout"
        item={assignTarget}
        onClose={() => {
          setAssignTarget(null);
        }}
        onAssigned={reload}
      />
      <DeleteLayoutDialog
        layout={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onDeleted={(layout) => {
          reload();
          toast.success(`${layout.name} deleted`);
        }}
        onReread={reload}
        rowFocus={{
          mode: 'row',
          order: rows.map((layout) => layout.id),
          row: rowByTestId('layouts-row-'),
          primary: elementByTestId('layouts-create'),
        }}
      />
    </>
  );

  if (state.status === 'error') {
    return (
      <Page title="Layouts">
        <ErrorNotice error={state.error} title="The layouts could not be loaded" onRetry={reload} />
      </Page>
    );
  }

  if (ready && layouts.length === 0) {
    return (
      <Page title="Layouts">
        <div className="tx-stack" data-testid="layouts-empty">
          {state.refreshError !== null && (
            <ErrorNotice
              error={state.refreshError}
              title="The layouts could not be refreshed"
              onRetry={refresh}
            />
          )}
          <EmptyState
            icon={LayoutTemplate}
            title="No layouts yet"
            action={canCreate ? createButton('lg') : undefined}
          >
            <Guidance text={LAYOUTS_EMPTY} permission="content.write" />
          </EmptyState>
        </div>
        {dialogs}
      </Page>
    );
  }

  return (
    <Page title="Layouts" subtitle={ready ? countLabel(layouts.length, 'layout') : undefined}>
      <div className="tx-stack">
        <div className="tx-filter-row">
          <div className="tx-filter-row__filters">
            <SearchField
              label="Search layouts"
              value={query}
              onChange={setQuery}
              data-testid="layouts-search"
            />
          </div>
          <div className="tx-filter-row__end">
            <IconButton
              icon={RefreshCw}
              label="Refresh"
              aria-disabled={refreshing || loading || undefined}
              aria-busy={refreshing || undefined}
              onClick={refresh}
              data-testid="layouts-refresh"
            />
            {/* Only once the list is known: an empty list swaps this row for the empty state's own
            button, and a press on this one, focused while loading, would land on nothing. */}
            {canCreate && ready && createButton('md')}
          </div>
        </div>

        {duplication.failed !== null && (
          <WriteErrorNotice
            failure={duplication.failed.failure}
            {...duplicatedWords(duplication.failed.name)}
            onDismiss={duplication.dismiss}
          />
        )}
        {ready && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The layouts could not be refreshed"
            onRetry={refresh}
          />
        )}

        {/* The page subtitle says how many there are; this line is the live region for a
            search, and shows only while one narrows the list. */}
        <span
          className={searching ? 'tx-toolbar__count' : 'tx-toolbar__count tx-visually-hidden'}
          aria-live="polite"
          data-testid="layouts-count"
        >
          {loading
            ? 'Loading layouts'
            : searching
              ? `${String(rows.length)} of ${countLabel(layouts.length, 'layout')}`
              : countLabel(layouts.length, 'layout')}
        </span>

        <div data-testid="layouts-table">
          <DataTable
            caption="Layouts"
            columns={columns}
            rows={rows}
            rowId={(layout) => layout.id}
            sort={sort}
            onSortChange={setSort}
            // Edit alone is the name's link: no menu without another action.
            rowActions={canAssign || canCreate || canDelete ? rowMenu : undefined}
            rowTestId={(layout) => `layouts-row-${layout.id}`}
            loading={loading || refreshing}
            empty={
              <EmptyState
                variant="inline"
                icon={SearchX}
                title="No layout matches"
                action={
                  <Button
                    onClick={() => {
                      setQuery('');
                      // This button goes with the empty state.
                      elementByTestId('layouts-search')()?.focus();
                    }}
                  >
                    Clear search
                  </Button>
                }
              >
                No layout has those words in its name, its description or the playlist of a zone.
              </EmptyState>
            }
          />
        </div>
      </div>
      {dialogs}
    </Page>
  );
}

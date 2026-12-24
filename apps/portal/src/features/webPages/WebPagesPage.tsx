import type { MediaDto, WebPageDto } from '@tinnox/contracts';
import { useMemo, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { usedInLabel } from '../../lib/apps.ts';
import { sortRows, type SortState } from '../../lib/listView.ts';
import {
  DEFAULT_WEB_PAGE_SORT,
  fallbackChoices,
  fallbackLabel,
  filterWebPageList,
  pageWidthLabel,
  WEB_PAGE_SORT_ACCESSORS,
  webPageCount,
  WEB_PAGES_INTRO,
  WEB_PAGES_OFF,
} from '../../lib/webPages.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import {
  Ellipsis,
  ExternalLink,
  Globe,
  Plus,
  RefreshCw,
  SearchX,
  SquarePen,
  Trash,
} from '../../ui/icons.ts';
import {
  Button,
  DataTable,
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
  VisuallyHidden,
  type DataTableColumn,
} from '../../ui/index.ts';
import { elementByTestId, rowByTestId } from '../shared/index.ts';
import { AddWebPageDialog } from './AddWebPageDialog.tsx';
import { DeleteWebPageDialog } from './DeleteWebPageDialog.tsx';
import { EditWebPageDialog } from './EditWebPageDialog.tsx';
import './webPages.css';

const loadWebPages = (signal: AbortSignal) => api.listWebPages(signal);
const loadMedia = async (signal: AbortSignal) => (await api.listMedia(signal)).items;
const NO_PAGES: readonly WebPageDto[] = [];

/** The ready images of the library, for the fallback choices, from the whole library's state. */
function imagesOf(media: LoadState<MediaDto[]>): LoadState<readonly MediaDto[]> {
  return media.status === 'ready' ? { ...media, data: fallbackChoices(media.data) } : media;
}

/**
 * Media, Web pages (CMS-18, docs/portal-v2/stage-c-web-pages.md, section 4.4). A web page is
 * added by its public address; nothing is uploaded, and the screen loads the page live. The list
 * shows each page's name, address, page width, fallback image and where it is used, with "Open
 * in a new tab". There is no preview frame anywhere in the portal: its Content-Security-Policy
 * allows none. Editors and up add, edit and delete; a Viewer sees the list only.
 *
 * While the organisation's switch is off (`features.webPages` of the session), the page says so
 * and offers no add or edit, which would be refused; pages already stored stay listed, if the
 * list can be read, and can still be deleted by a role with `content.delete`.
 */
// shortcut: no grid, bulk selection or pagination, as on the Apps page; add them when an
// organisation has over 100 web pages.
export function WebPagesPage() {
  const session = useSession();
  const on = session.features.webPages;
  // Adding and editing need the switch (step 3 refuses POST and PATCH while it is off). Deleting
  // does not: an organisation can remove stored addresses, which may be secret links (section
  // 2.3 of the design note), also once web pages are switched off.
  const canWrite = useCan('content.write') && on;
  const canDelete = useCan('content.delete');
  const toast = useToast();
  const { state, reload } = useLoad(loadWebPages);
  const media = useLoad(loadMedia);
  const images = useMemo(() => imagesOf(media.state), [media.state]);
  const mediaById = useMemo(
    () =>
      media.state.status === 'ready'
        ? new Map(media.state.data.map((item) => [item.id, item]))
        : null,
    [media.state],
  );
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>(DEFAULT_WEB_PAGE_SORT);
  const [adding, setAdding] = useState(false);
  const [editTarget, setEditTarget] = useState<WebPageDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WebPageDto | null>(null);
  // The state a refresh was asked from; a new state, good or bad, ends the refresh.
  const [refreshFrom, setRefreshFrom] = useState<LoadState<WebPageDto[]> | null>(null);

  const ready = state.status === 'ready';
  const loading = state.status === 'loading';
  const refreshing = refreshFrom !== null && refreshFrom === state;
  const pages = ready ? state.data : NO_PAGES;
  const filtered = query.trim() !== '';
  const rows = useMemo(
    () => sortRows(filterWebPageList(pages, query), sort, WEB_PAGE_SORT_ACCESSORS),
    [pages, query, sort],
  );

  const refresh = () => {
    setRefreshFrom(state);
    reload();
    media.reload();
  };

  const columns: readonly DataTableColumn<WebPageDto>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      grow: true,
      cell: (page) => (
        <NameCell
          name={page.name}
          meta={page.description ?? undefined}
          media={
            <span className="tx-web-page-icon-tile">
              <Icon icon={Globe} />
            </span>
          }
        />
      ),
    },
    {
      id: 'address',
      header: 'Address',
      sortable: true,
      cell: (page) => (
        <a
          className="tx-web-page-address"
          href={page.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="web-pages-open"
        >
          <Truncate full={page.url}>{page.url}</Truncate>
          <Icon icon={ExternalLink} size={14} />
          <VisuallyHidden>, open in a new tab</VisuallyHidden>
        </a>
      ),
    },
    {
      id: 'width',
      header: 'Page width',
      sortable: true,
      numeric: true,
      priority: 4,
      cell: (page) => pageWidthLabel(page.pageWidthPx),
    },
    {
      id: 'fallback',
      header: 'Fallback image',
      nowrap: true,
      priority: 3,
      cell: (page) => (
        <span className={page.fallbackMediaId === null ? 'tx-muted' : undefined}>
          {fallbackLabel(page.fallbackMediaId, mediaById)}
        </span>
      ),
    },
    {
      id: 'used',
      header: 'Used in',
      sortable: true,
      nowrap: true,
      priority: 2,
      cell: (page) => (
        <span className={page.usageCount === 0 ? 'tx-muted' : undefined}>
          {usedInLabel(page.usageCount)}
        </span>
      ),
    },
  ];

  const rowMenu = (page: WebPageDto) => (
    <Menu
      placement="bottom-end"
      trigger={(props) => (
        <IconButton
          {...props}
          icon={Ellipsis}
          label={`Actions for ${page.name}`}
          data-testid="web-pages-row-menu"
        />
      )}
    >
      {canWrite && (
        <MenuItem
          icon={SquarePen}
          onSelect={() => {
            setEditTarget(page);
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
              setDeleteTarget(page);
            }}
          >
            Delete
          </MenuItem>
        </>
      )}
    </Menu>
  );

  const addButton = (size: 'md' | 'lg') => (
    <Button
      variant="primary"
      size={size}
      icon={Plus}
      onClick={() => {
        setAdding(true);
      }}
      data-testid="web-pages-add"
    >
      Add web page
    </Button>
  );

  const dialogs = (
    <>
      {/* Always rendered, gated by their `open`: Add and Edit are offered only while the switch is
          on, but one already open stays if a refreshed session says it went off, so its draft and
          the server's refusal stay readable, and its close runs the focus return. */}
      <AddWebPageDialog
        open={adding}
        images={images}
        onReread={reload}
        onClose={() => {
          setAdding(false);
        }}
        onAdded={() => {
          reload();
        }}
      />
      <EditWebPageDialog
        page={editTarget}
        images={images}
        onReread={reload}
        onClose={() => {
          setEditTarget(null);
        }}
        onSaved={() => {
          reload();
        }}
      />
      <DeleteWebPageDialog
        page={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onDeleted={(page) => {
          reload();
          toast.success(`${page.name} deleted`);
        }}
        onReread={reload}
        rowFocus={{
          mode: 'row',
          order: rows.map((page) => page.id),
          row: rowByTestId('web-pages-row-'),
          primary: elementByTestId('web-pages-add'),
        }}
      />
    </>
  );

  // Switched off: the sentence, and the pages already stored, when they can be read (only Delete
  // is offered for them). A list that cannot be read says nothing more: the switch is the reason.
  // While the list loads, the list's own loading state shows below the sentence.
  if (!on && (state.status === 'error' || (ready && pages.length === 0))) {
    return (
      <Page title="Web pages">
        <EmptyState icon={Globe} title="Web pages are not switched on">
          <span data-testid="web-pages-off">{WEB_PAGES_OFF}</span>
        </EmptyState>
        {dialogs}
      </Page>
    );
  }

  if (state.status === 'error') {
    return (
      <Page title="Web pages">
        <ErrorNotice
          error={state.error}
          title="The web pages could not be loaded"
          onRetry={reload}
        />
      </Page>
    );
  }

  if (ready && pages.length === 0) {
    return (
      <Page title="Web pages">
        <div className="tx-stack" data-testid="web-pages-empty">
          {state.refreshError !== null && (
            <ErrorNotice
              error={state.refreshError}
              title="The web pages could not be refreshed"
              onRetry={refresh}
            />
          )}
          <EmptyState
            icon={Globe}
            title="No web pages yet"
            action={canWrite ? addButton('lg') : undefined}
          >
            {canWrite
              ? 'Add a web page by its public address, then put it into a playlist like an image.'
              : 'An editor adds web pages by their public address.'}
          </EmptyState>
        </div>
        {dialogs}
      </Page>
    );
  }

  return (
    <Page title="Web pages" subtitle={ready ? webPageCount(pages.length) : undefined}>
      <div className="tx-stack">
        {on ? (
          <p className="tx-page-intro">{WEB_PAGES_INTRO}</p>
        ) : (
          <p className="tx-page-intro" data-testid="web-pages-off">
            {WEB_PAGES_OFF}
          </p>
        )}
        <div className="tx-filter-row">
          <div className="tx-filter-row__filters">
            <SearchField
              label="Search web pages"
              value={query}
              onChange={setQuery}
              data-testid="web-pages-search"
            />
          </div>
          <div className="tx-filter-row__end">
            <IconButton
              icon={RefreshCw}
              label="Refresh"
              aria-disabled={refreshing || loading || undefined}
              aria-busy={refreshing || undefined}
              onClick={refresh}
              data-testid="web-pages-refresh"
            />
            {/* Only once the list is known: an empty list swaps this row for the empty state's own
            button, and a press on this one, focused while loading, would land on nothing. */}
            {canWrite && ready && addButton('md')}
          </div>
        </div>

        {ready && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The web pages could not be refreshed"
            onRetry={refresh}
          />
        )}

        {/* The page subtitle says how many there are; this line is the live region for a
            search, and shows only while one narrows the list. */}
        <span
          className={filtered ? 'tx-toolbar__count' : 'tx-toolbar__count tx-visually-hidden'}
          aria-live="polite"
          data-testid="web-pages-count"
        >
          {loading
            ? 'Loading web pages'
            : filtered
              ? `${String(rows.length)} of ${webPageCount(pages.length)}`
              : webPageCount(pages.length)}
        </span>

        <DataTable
          caption="Web pages"
          columns={columns}
          rows={rows}
          rowId={(page) => page.id}
          sort={sort}
          onSortChange={setSort}
          rowActions={canWrite || canDelete ? rowMenu : undefined}
          rowTestId={(page) => `web-pages-row-${page.id}`}
          loading={loading || refreshing}
          empty={
            <EmptyState
              variant="inline"
              icon={SearchX}
              title="No web page matches"
              action={
                <Button
                  onClick={() => {
                    setQuery('');
                    // This button goes with the empty state.
                    elementByTestId('web-pages-search')()?.focus();
                  }}
                >
                  Clear search
                </Button>
              }
            >
              No web page has those words in its name, description or address.
            </EmptyState>
          }
        />
      </div>
      {dialogs}
    </Page>
  );
}

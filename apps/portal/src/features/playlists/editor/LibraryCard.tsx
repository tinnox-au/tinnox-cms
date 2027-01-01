import type { AppDto, Limits, WayfindingAppDto, WebPageDto } from '@tinnox/contracts';
import { useId, useMemo, useState, type DragEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { LIBRARY_ROOT_LABEL } from '../../../lib/folderChoice.ts';
import { mediaDisplayName } from '../../../lib/mediaName.ts';
import {
  ALL_FOLDERS,
  appMetaLabel,
  capacityMessage,
  filterApps,
  filterLibrary,
  filterWayfindingApps,
  filterWebPages,
  libraryCountLabel,
  libraryFiltersActive,
  libraryMetaLabel,
  mediaOnlyFilters,
  NO_LIBRARY_FILTERS,
  notReadyNote,
  readyMedia,
  remainingCapacity,
  ROOT_FOLDER,
  usageInDraft,
  usageLabel,
  WAYFINDING_META_LABEL,
  webPageMetaLabel,
  type EditorDraft,
  type KindFilter,
  type LibraryEntry,
  type LibraryFilters,
} from '../../../lib/playlistEditor.ts';
import { pruneSelection } from '../../../lib/selection.ts';
import { Check, Globe, Images, MapPinned, Plus, RefreshCw, SearchX } from '../../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  ErrorNotice,
  Icon,
  IconButton,
  SearchField,
  Select,
  Skeleton,
  SkeletonGroup,
  Truncate,
  VisuallyHidden,
} from '../../../ui/index.ts';
import { elementByTestId, MediaThumb, TagFilter, useFolders, useTags } from '../../shared/index.ts';
import { APP_TYPE_ICONS } from '../../apps/appIcons.ts';
import { MEDIA_DRAG_TYPE, type DragSource } from './dragSource.ts';
import type { Library } from './useLibrary.ts';
import './playlistEditor.css';

type DraftLimits = Pick<
  Limits,
  'minImageItemDurationMs' | 'maxImageItemDurationMs' | 'maxPlaylistItems'
>;

/** Cards shown at first, and added by each "Show more". */
const PAGE = 30;

const KIND_CHOICES: readonly { readonly value: KindFilter; readonly label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: 'document', label: 'Documents' },
  { value: 'app', label: 'Apps' },
];

/** Offered only while the organisation's switch for web pages is on. */
const WEB_CHOICE = { value: 'web', label: 'Web pages' } as const;

/**
 * Offered only while the organisation's wayfinding is switched on (W16). Named as on Apps ›
 * Wayfinding, where these are made: a Wayfinding app, not a map (Michael, 24 December 2026).
 */
const MAP_CHOICE = { value: 'wayfinding', label: 'Wayfinding' } as const;

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;

const NO_APPS: readonly AppDto[] = [];
const NO_MAPS: readonly WayfindingAppDto[] = [];
const NO_WEB_PAGES: readonly WebPageDto[] = [];

function LibrarySkeleton({ label }: { readonly label?: string }) {
  return (
    <SkeletonGroup label={label} className="tx-playlist-editor__library-grid">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="tx-stack tx-stack--tight">
          <Skeleton variant="block" height="96px" />
          <Skeleton width="70%" />
          <Skeleton width="45%" />
        </div>
      ))}
    </SkeletonGroup>
  );
}

export interface LibraryCardProps extends Library {
  readonly draft: EditorDraft;
  readonly limits: DraftLimits;
  /**
   * Null in a dialog, with no sequence to drag to (a zone of a layout): a press adds, and the links
   * to the media library open a new tab, since leaving would drop what is chosen.
   */
  readonly dragSource: RefObject<DragSource | null> | null;
  /** Appends the item to the sequence; returns where it went, or null when refused. */
  readonly onAdd: (entry: LibraryEntry) => number | null;
  /**
   * Nothing can be added now (`locked` of the editor's useDraftSave: a save is pending): the
   * cards neither add nor drag. Search, filters and "Show more" still work; they change no draft.
   */
  readonly locked: boolean;
}

/**
 * The ready media of the library and the apps, to add to the sequence: search, kind, folder
 * and tag filters over a grid of cards. A card is one button: pressing it (or Enter or Space)
 * appends the file or app to the sequence; dragging it onto the filmstrip puts it where it
 * is dropped. Only ready media is listed; the files that are not ready are counted. Apps have
 * no folder or tag, so "All" lists them after the media only while neither filter is on.
 */
export function LibraryCard({
  media,
  apps,
  webPages,
  maps,
  draft,
  limits,
  dragSource,
  onAdd,
  locked,
}: LibraryCardProps) {
  const tags = useTags('media');
  const folders = useFolders();
  const elsewhere = dragSource === null ? NEW_TAB : {};
  const inNewTab = dragSource === null && <VisuallyHidden>, in a new tab</VisuallyHidden>;
  const [filters, setFilters] = useState<LibraryFilters>(NO_LIBRARY_FILTERS);
  const [shown, setShown] = useState(PAGE);
  const hintId = useId();
  const appsNoteId = useId();

  const all = media.state.status === 'ready' ? media.state.data.items : null;
  const ready = useMemo(() => (all === null ? [] : readyMedia(all)), [all]);
  // A tag deleted elsewhere no longer filters anything.
  const tagFilter = useMemo(
    () =>
      tags.status === 'ready'
        ? pruneSelection(
            filters.tags,
            tags.tags.map((tag) => tag.id),
          )
        : filters.tags,
    [filters.tags, tags.status, tags.tags],
  );
  const effective = useMemo(() => ({ ...filters, tags: tagFilter }), [filters, tagFilter]);
  const matches = useMemo(() => filterLibrary(ready, effective), [ready, effective]);
  const appList = apps.state.status === 'ready' ? apps.state.data : NO_APPS;
  const appMatches = useMemo(() => filterApps(appList, effective), [appList, effective]);
  const webList =
    webPages !== null && webPages.state.status === 'ready' ? webPages.state.data : NO_WEB_PAGES;
  const webMatches = useMemo(() => filterWebPages(webList, effective), [webList, effective]);
  const mapList = maps !== null && maps.state.status === 'ready' ? maps.state.data : NO_MAPS;
  const mapMatches = useMemo(() => filterWayfindingApps(mapList, effective), [mapList, effective]);
  const loading = {
    app: apps.state.status === 'loading',
    web: webPages?.state.status === 'loading',
    wayfinding: maps?.state.status === 'loading',
  };
  // "All" lists a kind only once every kind before it has answered or failed: a late first answer
  // then adds cards at the end and moves none (CMS-317). A kind's own chip waits for no other list.
  const holdWeb = filters.kind === 'all' && loading.app;
  const holdMaps = filters.kind === 'all' && (loading.app || loading.web);
  const entries = useMemo<readonly LibraryEntry[]>(
    () => [
      ...matches.map((item) => ({ kind: 'media' as const, media: item })),
      ...appMatches.map((app) => ({ kind: 'app' as const, app })),
      ...(holdWeb ? NO_WEB_PAGES : webMatches).map((webPage) => ({
        kind: 'web' as const,
        webPage,
      })),
      ...(holdMaps ? NO_MAPS : mapMatches).map((wayfindingApp) => ({
        kind: 'wayfinding' as const,
        wayfindingApp,
      })),
    ],
    [matches, appMatches, webMatches, mapMatches, holdWeb, holdMaps],
  );
  const kindChoices = [
    ...KIND_CHOICES,
    ...(webPages === null ? [] : [WEB_CHOICE]),
    ...(maps === null ? [] : [MAP_CHOICE]),
  ];
  // Apps, web pages and maps have no folder or tags: those filters do nothing while one is chosen.
  const appsOnly =
    filters.kind === 'app' || filters.kind === 'web' || filters.kind === 'wayfinding';
  const otherCount = appList.length + webList.length + mapList.length;
  const waiting = loading.app || loading.web || loading.wayfinding;
  const empty = ready.length === 0 && otherCount === 0;
  // The total needs every list. A filtered search needs only the kinds that can match.
  const waitingForMatches = appsOnly
    ? loading[filters.kind]
    : filters.kind === 'all' && !mediaOnlyFilters(effective) && waiting;
  // In the dialog, let the tag filter take its final height before a file can be pressed.
  const libraryStatus =
    media.state.status === 'ready' && dragSource === null && tags.status === 'loading'
      ? 'loading'
      : media.state.status;
  const showCount = libraryStatus === 'ready' && !waiting;
  const usage = useMemo(() => usageInDraft(draft), [draft]);
  const filtered = libraryFiltersActive(effective);
  const full = remainingCapacity(draft, limits) === 0;
  // A card adds nothing while the playlist is full or the editor takes no input.
  const closed = full || locked;
  const notReady = all === null ? null : notReadyNote(all.length - ready.length);

  const setFilter = (change: Partial<LibraryFilters>) => {
    setFilters((previous) => ({ ...previous, ...change }));
    setShown(PAGE);
  };

  const folderOptions = folders.status === 'ready' ? folders.folders : [];

  const dragProps = (entry: LibraryEntry, id: string, name: string) =>
    dragSource === null
      ? undefined
      : {
          draggable: !closed,
          onDragStart: (event: DragEvent) => {
            dragSource.current = entry;
            event.dataTransfer.effectAllowed = 'copy';
            event.dataTransfer.setData(MEDIA_DRAG_TYPE, id);
            event.dataTransfer.setData('text/plain', name);
          },
          onDragEnd: () => {
            dragSource.current = null;
          },
        };

  return (
    <Card
      as="section"
      aria-labelledby="tx-playlist-editor-library"
      className="tx-playlist-editor-library"
      data-testid="playlist-editor-library"
    >
      <CardHeader
        id="tx-playlist-editor-library"
        title="Add media or apps"
        size="title"
        description={
          dragSource === null
            ? 'Choose a file or an app to add it at the end.'
            : 'Choose a file or an app to add it at the end, or drag it to a place in the sequence.'
        }
        actions={
          <IconButton
            icon={RefreshCw}
            label="Refresh library"
            onClick={() => {
              media.reload();
              apps.reload();
              webPages?.reload();
              maps?.reload();
              tags.reload();
              folders.reload();
            }}
            data-testid="playlist-editor-library-refresh"
          />
        }
      />

      <div className="tx-playlist-editor-library__filters">
        <SearchField
          label="Search media and apps"
          value={filters.query}
          onChange={(query) => {
            setFilter({ query });
          }}
          className="tx-playlist-editor-library__search"
          data-autofocus={dragSource === null || undefined}
          data-testid="playlist-editor-library-search"
        />
        <Select
          size="sm"
          aria-label="Folder"
          className="tx-playlist-editor-library__folder"
          value={filters.folder}
          disabled={folders.status === 'loading' || appsOnly}
          aria-describedby={appsOnly ? appsNoteId : undefined}
          onChange={(event) => {
            setFilter({ folder: event.target.value });
          }}
          data-testid="playlist-editor-library-folder"
        >
          <option value={ALL_FOLDERS}>
            {folders.status === 'loading' ? 'Loading folders' : 'All folders'}
          </option>
          <option value={ROOT_FOLDER}>{LIBRARY_ROOT_LABEL}</option>
          {folderOptions.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.name}
            </option>
          ))}
        </Select>
        <div className="tx-cluster" role="group" aria-label="Kind">
          {kindChoices.map((choice) => (
            <Chip
              key={choice.value}
              selected={filters.kind === choice.value}
              onToggle={() => {
                setFilter({ kind: choice.value });
              }}
            >
              {choice.label}
            </Chip>
          ))}
        </div>
        <TagFilter
          tags={tags}
          disabled={appsOnly}
          describedBy={appsOnly ? appsNoteId : undefined}
          selected={tagFilter}
          onChange={(next) => {
            setFilter({ tags: next });
          }}
          testId="playlist-editor-library-tags"
        />
      </div>
      {appsOnly && (
        <p
          id={appsNoteId}
          className="tx-small tx-muted"
          data-testid="playlist-editor-library-apps-note"
        >
          {filters.kind === 'web'
            ? 'Web pages'
            : filters.kind === 'wayfinding'
              ? 'Wayfinding apps'
              : 'Apps'}{' '}
          have no folder or tags.
        </p>
      )}

      {folders.status === 'error' && (
        <ErrorNotice
          error={folders.error}
          title="The folders could not be loaded"
          onRetry={folders.reload}
        />
      )}

      {full && (
        <div data-testid="playlist-editor-library-full">
          <Banner tone="warn" live="polite">
            {capacityMessage(limits)}
          </Banner>
        </div>
      )}

      {libraryStatus === 'loading' && <LibrarySkeleton label="Loading media" />}

      {media.state.status === 'error' && (
        <ErrorNotice
          error={media.state.error}
          title="Media could not be loaded"
          onRetry={media.reload}
        />
      )}

      {apps.state.status === 'error' && (
        <ErrorNotice
          error={apps.state.error}
          title="Apps could not be loaded"
          onRetry={apps.reload}
        />
      )}

      {webPages?.state.status === 'error' && (
        <ErrorNotice
          error={webPages.state.error}
          title="Web pages could not be loaded"
          onRetry={webPages.reload}
        />
      )}

      {maps?.state.status === 'error' && (
        <ErrorNotice
          error={maps.state.error}
          title="Maps could not be loaded"
          onRetry={maps.reload}
        />
      )}

      {media.state.status === 'ready' && media.state.refreshError !== null && (
        <ErrorNotice
          error={media.state.refreshError}
          title="The list could not be refreshed"
          onRetry={media.reload}
        />
      )}

      <p
        className={libraryStatus === 'ready' ? 'tx-toolbar__count' : 'tx-visually-hidden'}
        aria-live="polite"
        data-testid="playlist-editor-library-count"
      >
        {showCount &&
          libraryCountLabel(
            entries.length,
            ready.length + otherCount,
            filtered,
            otherCount > 0 ? 'item' : 'file',
          )}
      </p>

      {libraryStatus === 'ready' && (
        <>
          {entries.length === 0 && (empty ? waiting : waitingForMatches) ? (
            <LibrarySkeleton />
          ) : empty ? (
            <EmptyState
              variant="inline"
              icon={Images}
              title="No ready media or apps"
              action={
                <ButtonLink to="/media" icon={Plus} {...elsewhere}>
                  Open the media library
                  {inNewTab}
                </ButtonLink>
              }
            >
              Upload files in the media library, or create an app under Apps. They can be added here
              once they are ready.
            </EmptyState>
          ) : entries.length === 0 ? (
            <EmptyState
              variant="inline"
              icon={SearchX}
              title="Nothing matches"
              action={
                <Button
                  onClick={() => {
                    setFilters(NO_LIBRARY_FILTERS);
                    setShown(PAGE);
                    // This button goes with the empty state.
                    elementByTestId('playlist-editor-library-search')()?.focus();
                  }}
                >
                  Clear filters
                </Button>
              }
            >
              Nothing ready matches the search and filters.
            </EmptyState>
          ) : (
            <>
              <p id={hintId} className="tx-visually-hidden">
                Adds it at the end of the sequence.
              </p>
              {/* Use the switches so late lists cannot add or rewrap the note and move the files. */}
              {mediaOnlyFilters(effective) && filters.kind === 'all' && (
                <p className="tx-small tx-muted">
                  {webPages === null && maps === null
                    ? 'Apps have no folder or tags, so they are not listed while those filters are on.'
                    : 'Apps, web pages and Wayfinding apps have no folder or tags, so they are not listed while those filters are on.'}
                </p>
              )}
              <ul
                className="tx-playlist-editor__library-grid"
                aria-label={
                  webPages === null && maps === null
                    ? 'Ready media and apps'
                    : 'Ready media, apps, web pages and maps'
                }
              >
                {entries.slice(0, shown).map((entry) => {
                  if (entry.kind === 'web') {
                    const { webPage } = entry;
                    const used = usageLabel(usage.get(webPage.id) ?? 0);
                    return (
                      <li key={webPage.id}>
                        <button
                          type="button"
                          className="tx-playlist-editor-media"
                          {...dragProps(entry, webPage.id, webPage.name)}
                          aria-disabled={closed || undefined}
                          aria-describedby={hintId}
                          data-web-page-id={webPage.id}
                          data-testid="playlist-editor-library-web-page"
                          onClick={() => {
                            if (!closed) onAdd(entry);
                          }}
                        >
                          <span className="tx-playlist-editor-media__thumb">
                            <span className="tx-playlist-editor-app-thumb">
                              <Icon icon={Globe} size={28} />
                            </span>
                            <span className="tx-playlist-editor-media__add" aria-hidden="true">
                              <Icon icon={Plus} size={16} />
                            </span>
                          </span>
                          {/* The name comes from the content, so it holds every word shown (WCAG 2.5.3). */}
                          <span className="tx-visually-hidden">Add </span>
                          <Truncate className="tx-playlist-editor-media__name">
                            {webPage.name}
                          </Truncate>
                          <span className="tx-visually-hidden">, </span>
                          <span className="tx-playlist-editor-media__details">
                            <span className="tx-playlist-editor-media__meta">
                              {webPageMetaLabel(webPage)}
                            </span>
                            {used !== null && (
                              <span className="tx-playlist-editor-media__used">
                                <Icon icon={Check} size={14} />
                                <span className="tx-visually-hidden">, </span>
                                {used}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  }
                  if (entry.kind === 'wayfinding') {
                    const { wayfindingApp } = entry;
                    const used = usageLabel(usage.get(wayfindingApp.id) ?? 0);
                    return (
                      <li key={wayfindingApp.id}>
                        <button
                          type="button"
                          className="tx-playlist-editor-media"
                          {...dragProps(entry, wayfindingApp.id, wayfindingApp.name)}
                          aria-disabled={closed || undefined}
                          aria-describedby={hintId}
                          data-wayfinding-app-id={wayfindingApp.id}
                          data-testid="playlist-editor-library-map"
                          onClick={() => {
                            if (!closed) onAdd(entry);
                          }}
                        >
                          <span className="tx-playlist-editor-media__thumb">
                            <span className="tx-playlist-editor-app-thumb">
                              <Icon icon={MapPinned} size={28} />
                            </span>
                            <span className="tx-playlist-editor-media__add" aria-hidden="true">
                              <Icon icon={Plus} size={16} />
                            </span>
                          </span>
                          {/* The name comes from the content, so it holds every word shown (WCAG 2.5.3). */}
                          <span className="tx-visually-hidden">Add </span>
                          <Truncate className="tx-playlist-editor-media__name">
                            {wayfindingApp.name}
                          </Truncate>
                          <span className="tx-visually-hidden">, </span>
                          <span className="tx-playlist-editor-media__details">
                            <span className="tx-playlist-editor-media__meta">
                              {WAYFINDING_META_LABEL}
                            </span>
                            {used !== null && (
                              <span className="tx-playlist-editor-media__used">
                                <Icon icon={Check} size={14} />
                                <span className="tx-visually-hidden">, </span>
                                {used}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  }
                  if (entry.kind === 'app') {
                    const { app } = entry;
                    const used = usageLabel(usage.get(app.id) ?? 0);
                    return (
                      <li key={app.id}>
                        <button
                          type="button"
                          className="tx-playlist-editor-media"
                          {...dragProps(entry, app.id, app.name)}
                          aria-disabled={closed || undefined}
                          aria-describedby={hintId}
                          data-app-id={app.id}
                          data-testid="playlist-editor-library-app"
                          onClick={() => {
                            if (!closed) onAdd(entry);
                          }}
                        >
                          <span className="tx-playlist-editor-media__thumb">
                            <span className="tx-playlist-editor-app-thumb">
                              <Icon icon={APP_TYPE_ICONS[app.content.type]} size={28} />
                            </span>
                            <span className="tx-playlist-editor-media__add" aria-hidden="true">
                              <Icon icon={Plus} size={16} />
                            </span>
                          </span>
                          {/* The name comes from the content, so it holds every word shown (WCAG 2.5.3). */}
                          <span className="tx-visually-hidden">Add </span>
                          <Truncate className="tx-playlist-editor-media__name">{app.name}</Truncate>
                          <span className="tx-visually-hidden">, </span>
                          <span className="tx-playlist-editor-media__details">
                            <span className="tx-playlist-editor-media__meta">
                              {appMetaLabel(app)}
                            </span>
                            {used !== null && (
                              <span className="tx-playlist-editor-media__used">
                                <Icon icon={Check} size={14} />
                                <span className="tx-visually-hidden">, </span>
                                {used}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  }
                  const item = entry.media;
                  const name = mediaDisplayName(item);
                  const used = usageLabel(usage.get(item.id) ?? 0);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="tx-playlist-editor-media"
                        {...dragProps(entry, item.id, name)}
                        aria-disabled={closed || undefined}
                        aria-describedby={hintId}
                        data-media-id={item.id}
                        data-testid="playlist-editor-library-item"
                        onClick={() => {
                          if (!closed) onAdd(entry);
                        }}
                      >
                        <span className="tx-playlist-editor-media__thumb">
                          <MediaThumb media={item} size="fill" ratio="wide" />
                          <span className="tx-playlist-editor-media__add" aria-hidden="true">
                            <Icon icon={Plus} size={16} />
                          </span>
                        </span>
                        {/* The name comes from the content, so it holds every word shown (WCAG 2.5.3). */}
                        <span className="tx-visually-hidden">Add </span>
                        <Truncate className="tx-playlist-editor-media__name">{name}</Truncate>
                        <span className="tx-visually-hidden">, </span>
                        <span className="tx-playlist-editor-media__details">
                          <span className="tx-playlist-editor-media__meta">
                            {libraryMetaLabel(item)}
                          </span>
                          {used !== null && (
                            <span className="tx-playlist-editor-media__used">
                              <Icon icon={Check} size={14} />
                              <span className="tx-visually-hidden">, </span>
                              {used}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {entries.length > shown && (
                <div className="tx-cluster tx-playlist-editor-library__more">
                  <Button
                    onClick={() => {
                      setShown((previous) => previous + PAGE);
                    }}
                    data-testid="playlist-editor-library-more"
                  >
                    Show more
                  </Button>
                  <span className="tx-small tx-muted">
                    Showing {Math.min(shown, entries.length)} of {entries.length}
                  </span>
                </div>
              )}
            </>
          )}

          {notReady !== null && (
            <p className="tx-small tx-muted">
              {notReady} See the{' '}
              <Link to="/media" {...elsewhere}>
                media library{inNewTab}
              </Link>
              .
            </p>
          )}
        </>
      )}
    </Card>
  );
}

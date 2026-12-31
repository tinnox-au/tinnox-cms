import type {
  SiteDto,
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingVersionDto,
} from '@tinnox/contracts';
import { useCallback, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { formatBytes, formatTimestamp } from '../../lib/format.ts';
import {
  guidanceText,
  MAP_DRAFT_WAITING,
  MAP_NO_LINKS,
  MAP_NO_VERSIONS,
} from '../../lib/guidance.ts';
import { mediaLoadProblem } from '../../lib/mediaDetailState.ts';
import { memberLabel } from '../../lib/users.ts';
import {
  noStartLabel,
  opensLabel,
  VERSION_STATUS_LABELS,
  WAYFINDING_OFF,
  type CheckedHere,
} from '../../lib/wayfinding.ts';
import { closureZone } from '../../lib/wayfindingClosures.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import { Page } from '../../shell/Page.tsx';
import {
  ArrowLeft,
  CloudUpload,
  Columns2,
  Download,
  Ellipsis,
  MapPinned,
  Plus,
  QrCode,
  RefreshCw,
  SquarePen,
  Trash,
  Undo2,
} from '../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorNotice,
  Fact,
  Facts,
  IconButton,
  Menu,
  MenuItem,
  Skeleton,
  SkeletonGroup,
  StatusPill,
  useToast,
  type DataTableColumn,
} from '../../ui/index.ts';
import { CompareVersionDialog } from './CompareVersionDialog.tsx';
import { CreateLinkDialog } from './CreateLinkDialog.tsx';
import { DeleteMapDialog } from './DeleteMapDialog.tsx';
import { ExportMapDialog } from './ExportMapDialog.tsx';
import { ImportMapDialog } from './ImportMapDialog.tsx';
import { LinkCodeDialog } from './LinkCodeDialog.tsx';
import { LinkOpensReport } from './LinkOpensReport.tsx';
import { MapClosures } from './MapClosures.tsx';
import { MapScreensNotice } from './MapScreensNotice.tsx';
import { MapDetailsDialog } from './MapDetailsDialog.tsx';
import { PlaceListCard } from './PlaceListCard.tsx';
import {
  PublishMapDialog,
  type PublishMapDialogProps,
  type PublishTarget,
} from './PublishMapDialog.tsx';
import { RevokeLinkDialog } from './RevokeLinkDialog.tsx';
import { useCheckedVersion } from './useCheckedVersion.ts';
import { VersionWhen } from './VersionWhen.tsx';
import { WithdrawMapDialog } from './WithdrawMapDialog.tsx';
import './wayfinding.css';

const BACK = { to: '/apps/wayfinding', label: 'Wayfinding' };
const loadSites = (signal: AbortSignal) => api.listSites(signal);
/** The organisation's people, removed ones too: who imported and published each version. */
const loadPeople = async (signal: AbortSignal): Promise<ReadonlyMap<string, string>> =>
  new Map((await api.listMemberNames(signal)).map((member) => [member.id, memberLabel(member)]));

/** Everything the page shows of one map, read together. */
interface MapView {
  readonly map: WayfindingMapDto;
  readonly versions: readonly WayfindingVersionDto[];
  readonly links: readonly WayfindingLinkDto[];
}

/** The version visitors see, or saw last while the map is withdrawn, and when it was published. */
function lastSeenOf(
  versions: readonly WayfindingVersionDto[],
  published: WayfindingVersionDto | null,
): PublishMapDialogProps['lastSeen'] {
  return (published === null ? versions : [published]).reduce<PublishMapDialogProps['lastSeen']>(
    (last, { id: versionId, publishedAt }) =>
      publishedAt === null || (last !== null && last.publishedAt >= publishedAt)
        ? last
        : { versionId, publishedAt },
    null,
  );
}

/** What a reload after a publish or withdrawal refused as stale (409) found had changed, said once. */
function changeNote(before: string | null, after: MapView): string {
  const now = after.map.publishedVersionId;
  if (before === now) {
    return 'Another publish or a withdrawal came first. Check what visitors see now before you go on.';
  }
  if (now === null) return 'The map was withdrawn meanwhile: visitors see nothing now.';
  const version = after.versions.find((item) => item.id === now);
  return version === undefined
    ? 'Another version was published meanwhile.'
    : `Another version was published meanwhile: the one imported ${formatTimestamp(version.importedAt)}. Check it before you go on.`;
}

/**
 * One map (CMS-116; docs/wayfinding-plan.md section 6.2): its details, its versions (draft,
 * published, earlier) and its links. Every member sees it; what each role may do follows the
 * keys: `map.write` imports, edits the name and site, withdraws and deletes; `map.publish`
 * (Admin and Owner, W4) publishes and changes the public title; `map.link` makes and revokes
 * links. While wayfinding is switched off (W16) only the removals are offered, which the API
 * still takes.
 */
export function WayfindingMapPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const showOpens = params.get('opens') === 'day';
  const toast = useToast();
  const session = useSession();
  const on = session.features.wayfinding;
  // The role alone chooses the role sentences; the switch only hides the controls (W16).
  const mayWrite = useCan('map.write');
  const mayPublish = useCan('map.publish');
  const mayLink = useCan('map.link');
  const canWrite = mayWrite && on;
  const canPublish = mayPublish && on;
  const canLink = mayLink && on;
  const canRemove = useCan('map.write', 'remove');
  const canRevoke = useCan('map.link', 'remove');
  // A version's document holds hidden features, so reading one is for map.write; a read, so also
  // while read-only or switched off: an organisation can always see and take away what it has.
  const canRead = useCan('map.write', 'look');

  const load = useCallback(
    async (signal: AbortSignal): Promise<MapView> => {
      const [map, versions, links] = await Promise.all([
        api.getWayfindingMap(id, signal),
        api.listWayfindingVersions(id, signal),
        api.listWayfindingLinks(id, signal),
      ]);
      return { map, versions, links };
    },
    [id],
  );
  const { state, reload, setData } = useLoad(load);
  const sites = useLoad(loadSites);
  const people = useLoad(loadPeople).state;

  // Kept in this tab's memory only, for the publish's preview: never stored, never in an address.
  const [checkedHere, setCheckedHere] = useState<ReadonlyMap<string, CheckedHere>>(new Map());
  const [editing, setEditing] = useState<WayfindingMapDto | null>(null);
  const [importing, setImporting] = useState<WayfindingMapDto | null>(null);
  const [publishing, setPublishing] = useState<PublishTarget | null>(null);
  const [comparing, setComparing] = useState<WayfindingVersionDto | null>(null);
  const [exporting, setExporting] = useState<WayfindingVersionDto | null>(null);
  const [withdrawing, setWithdrawing] = useState<WayfindingMapDto | null>(null);
  const [deleting, setDeleting] = useState<WayfindingMapDto | null>(null);
  const [makingLink, setMakingLink] = useState<WayfindingMapDto | null>(null);
  const [showingCode, setShowingCode] = useState<WayfindingLinkDto | null>(null);
  const [revoking, setRevoking] = useState<WayfindingLinkDto | null>(null);
  // What visitors saw before a reload that a stale or lost publish asked for, when the data then
  // shown had arrived and the failure it then carried: that reload's answer says what changed.
  const [reloadFrom, setReloadFrom] = useState<{
    readonly published: string | null;
    readonly fetchedAt: number;
    readonly refreshError: unknown;
  } | null>(null);
  const [changed, setChanged] = useState<string | null>(null);

  const view = state.status === 'ready' ? state.data : null;
  // The published version's places, for a new link's starting place and for the place a link's
  // address leads to. A reader of documents only (it holds hidden features), also while read-only
  // or switched off: an address that leads to a place changes nothing.
  const publishedId = view?.map.publishedVersionId ?? null;
  const publishedCheck = useCheckedVersion(
    id,
    canRead ? publishedId : null,
    publishedId === null ? null : (checkedHere.get(publishedId) ?? null),
  );
  if (reloadFrom !== null && view !== null && state.status === 'ready') {
    const answered = state.fetchedAt !== reloadFrom.fetchedAt;
    // A reload that failed says so now, of the map as last read: the note is never left to
    // show at a later read, after something else the member did.
    const failed = state.refreshError !== null && state.refreshError !== reloadFrom.refreshError;
    if (answered || failed) {
      setChanged(changeNote(reloadFrom.published, view));
      setReloadFrom(null);
    }
  }

  const reloadAfterStale = () => {
    if (state.status === 'ready') {
      setReloadFrom({
        published: state.data.map.publishedVersionId,
        fetchedAt: state.fetchedAt,
        refreshError: state.refreshError,
      });
    }
    reload();
  };

  // A refresh that finds the map gone (a colleague deleted it) leaves nothing to act on: the page
  // of a map that was never there, not the map as last read with every button.
  const refreshFailure = state.status === 'ready' ? state.refreshError : null;
  const gone =
    mediaLoadProblem(isApiRequestError(refreshFailure) ? refreshFailure : null) === 'missing';
  if (state.status === 'error' || gone) {
    const failure = state.status === 'error' ? state.error : refreshFailure;
    const refusal = isApiRequestError(failure) ? failure : null;
    if (mediaLoadProblem(refusal) === 'missing') {
      return (
        <Page title="Map not found" back={BACK}>
          <Card data-testid="wayfinding-map-missing">
            <EmptyState
              variant="inline"
              level={2}
              icon={MapPinned}
              title="This map could not be loaded"
              action={
                <ButtonLink variant="primary" to="/apps/wayfinding" icon={ArrowLeft}>
                  Go to all maps
                </ButtonLink>
              }
            >
              It is not one of this organisation&rsquo;s maps. It may have been deleted, or the
              address may be wrong.
            </EmptyState>
          </Card>
        </Page>
      );
    }
    return (
      <Page title="Map" back={BACK}>
        <ErrorNotice error={failure} title="The map could not be loaded" onRetry={reload} />
      </Page>
    );
  }

  if (view === null) {
    return (
      <Page title="Map" back={BACK}>
        <SkeletonGroup label="Loading map" className="tx-stack">
          <Skeleton variant="block" height="160px" />
          <Skeleton variant="block" height="240px" />
        </SkeletonGroup>
      </Page>
    );
  }

  const { map, versions, links } = view;
  const keepChecked = (version: WayfindingVersionDto, checked: CheckedHere) => {
    const next = new Map(checkedHere);
    next.set(version.id, checked);
    setCheckedHere(next);
    reload();
  };
  const published = versions.find((version) => version.status === 'published') ?? null;
  const newestDraft = versions.find((version) => version.status === 'draft') ?? null;
  const draftWaiting =
    newestDraft !== null && (published === null || newestDraft.importedAt > published.importedAt);
  const publishedPlaces =
    publishedCheck.status === 'ready' ? (publishedCheck.data?.preview.places ?? null) : null;
  const placeName = (ref: string | null): string => {
    if (ref === null) return noStartLabel(publishedPlaces ?? []);
    const place = publishedPlaces?.find((item) => item.ref.toLowerCase() === ref.toLowerCase());
    return place === undefined ? ref : `${place.name} (${place.level})`;
  };
  const siteZone =
    sites.state.status === 'ready'
      ? sites.state.data.find((site) => site.id === map.siteId)?.timezone
      : undefined;
  const siteName =
    map.siteId === null
      ? 'No site'
      : sites.state.status === 'ready'
        ? (sites.state.data.find((site: SiteDto) => site.id === map.siteId)?.name ?? '')
        : '';

  const personName = (id: string | null): string | undefined =>
    id === null || people.status !== 'ready' ? undefined : people.data.get(id);

  const versionColumns: readonly DataTableColumn<WayfindingVersionDto>[] = [
    {
      id: 'status',
      header: 'Version',
      nowrap: true,
      cell: (version) => (
        <StatusPill
          tone={
            version.status === 'published' ? 'ok' : version.status === 'draft' ? 'warn' : 'neutral'
          }
        >
          {VERSION_STATUS_LABELS[version.status]}
        </StatusPill>
      ),
    },
    {
      id: 'imported',
      header: 'Imported',
      grow: true,
      cell: (version) => (
        <VersionWhen at={version.importedAt} by={personName(version.importedBy)} />
      ),
    },
    {
      id: 'published',
      header: 'Published',
      nowrap: true,
      priority: 3,
      cell: (version) =>
        version.publishedAt === null ? (
          <span className="tx-muted">Never</span>
        ) : (
          <VersionWhen at={version.publishedAt} by={personName(version.publishedBy)} />
        ),
    },
    {
      id: 'warnings',
      header: 'Warnings',
      numeric: true,
      priority: 4,
      cell: (version) => String(version.warningCodes.length),
    },
    {
      id: 'size',
      header: 'Size',
      numeric: true,
      priority: 4,
      cell: (version) => formatBytes(version.documentBytes),
    },
  ];

  const versionActions = (version: WayfindingVersionDto) => {
    const again = version.status === 'earlier';
    const comparable = published !== null && version.id !== published.id;
    return (
      <div className="tx-wf-version-actions">
        {version.status !== 'published' && canPublish && (
          <Button
            size="sm"
            onClick={() => {
              setPublishing({ version, checked: checkedHere.get(version.id) ?? null });
            }}
            data-testid={again ? 'wayfinding-version-publish-again' : 'wayfinding-version-publish'}
          >
            {again ? 'Publish again' : 'Publish'}
          </Button>
        )}
        {version.status === 'published' && canRemove && (
          <Button
            size="sm"
            icon={Undo2}
            onClick={() => {
              setWithdrawing(map);
            }}
            data-testid="wayfinding-version-withdraw"
          >
            Withdraw
          </Button>
        )}
        {canRead && (
          <Menu
            placement="bottom-end"
            trigger={(props) => (
              <IconButton
                {...props}
                icon={Ellipsis}
                label={`Actions for the version imported ${formatTimestamp(version.importedAt)}`}
                data-testid="wayfinding-version-menu"
              />
            )}
          >
            {comparable && (
              <MenuItem
                icon={Columns2}
                onSelect={() => {
                  setComparing(version);
                }}
              >
                What changed
              </MenuItem>
            )}
            <MenuItem
              icon={Download}
              onSelect={() => {
                setExporting(version);
              }}
            >
              Download map
            </MenuItem>
          </Menu>
        )}
      </div>
    );
  };

  const linkColumns: readonly DataTableColumn<WayfindingLinkDto>[] = [
    {
      id: 'label',
      header: 'Label',
      grow: true,
      cell: (link) => <span className="tx-wf-link-label">{link.label}</span>,
    },
    {
      id: 'start',
      header: 'Starting place',
      priority: 3,
      cell: (link) => (
        <span className={link.startRef === null ? 'tx-muted' : undefined}>
          {placeName(link.startRef)}
        </span>
      ),
    },
    {
      id: 'opens',
      header: 'Opens, 30 days',
      numeric: true,
      priority: 2,
      cell: (link) => opensLabel(link.opensLast30Days),
    },
    {
      id: 'state',
      header: 'State',
      nowrap: true,
      cell: (link) =>
        link.revokedAt === null ? (
          <StatusPill tone="ok">Active</StatusPill>
        ) : (
          <StatusPill tone="neutral" title={`Revoked ${formatTimestamp(link.revokedAt)}`}>
            Revoked
          </StatusPill>
        ),
    },
  ];

  const linkActions = (link: WayfindingLinkDto) => {
    if (link.revokedAt !== null) return null;
    return (
      <Menu
        placement="bottom-end"
        trigger={(props) => (
          <IconButton
            {...props}
            icon={Ellipsis}
            label={`Actions for ${link.label}`}
            data-testid="wayfinding-link-menu"
          />
        )}
      >
        <MenuItem
          icon={QrCode}
          onSelect={() => {
            // Read again: the window offers the places of the version published now.
            reload();
            setShowingCode(link);
          }}
        >
          Show code and address
        </MenuItem>
        {canRevoke && (
          <MenuItem
            icon={Trash}
            tone="danger"
            onSelect={() => {
              setRevoking(link);
            }}
          >
            Revoke
          </MenuItem>
        )}
      </Menu>
    );
  };

  return (
    <Page
      title={map.name}
      back={BACK}
      subtitle={published === null ? 'Not published' : 'Published'}
      actions={
        <>
          {canWrite && (
            <Button
              icon={SquarePen}
              onClick={() => {
                setEditing(map);
              }}
              data-testid="wayfinding-edit"
            >
              Edit details
            </Button>
          )}
          {canRemove && (
            <Button
              variant="danger"
              icon={Trash}
              onClick={() => {
                setDeleting(map);
              }}
              data-testid="wayfinding-delete"
            >
              Delete
            </Button>
          )}
        </>
      }
    >
      <div className="tx-stack">
        {!on && (
          <Banner tone="info" title="Wayfinding is not switched on">
            <p data-testid="wayfinding-off">{WAYFINDING_OFF}</p>
          </Banner>
        )}
        {state.status === 'ready' && state.refreshError !== null && (
          <ErrorNotice
            error={state.refreshError}
            title="The map could not be refreshed"
            onRetry={reload}
          />
        )}
        {changed !== null && (
          <Banner
            tone="warn"
            live="polite"
            title="What visitors see has changed"
            onDismiss={() => {
              setChanged(null);
            }}
          >
            <p data-testid="wayfinding-changed">{changed}</p>
          </Banner>
        )}

        <MapScreensNotice mapId={map.id} publishedVersionId={map.publishedVersionId} />

        <Card as="section" aria-labelledby="wayfinding-details-title">
          <CardHeader id="wayfinding-details-title" title="Details" />
          <Facts>
            <Fact label="Public title" testId="wayfinding-public-title">
              {map.publicTitle}
            </Fact>
            <Fact label="Site">{siteName}</Fact>
            <Fact label="Visitors see" testId="wayfinding-visitors-see">
              {published === null
                ? 'Nothing: no version is published'
                : `The version imported ${formatTimestamp(published.importedAt)}`}
            </Fact>
          </Facts>
        </Card>

        <Card as="section" flush aria-labelledby="wayfinding-versions-title">
          <CardHeader
            id="wayfinding-versions-title"
            title="Versions"
            actions={
              <>
                <IconButton
                  icon={RefreshCw}
                  label="Refresh"
                  onClick={reload}
                  data-testid="wayfinding-map-refresh"
                />
                {canWrite && versions.length > 0 && (
                  <ButtonLink
                    size="sm"
                    icon={SquarePen}
                    to={`/apps/wayfinding/${encodeURIComponent(map.id)}/places`}
                    data-testid="wayfinding-edit-places"
                  >
                    Edit places
                  </ButtonLink>
                )}
                {canWrite && (
                  <Button
                    size="sm"
                    icon={CloudUpload}
                    onClick={() => {
                      setImporting(map);
                    }}
                    data-testid="wayfinding-import"
                  >
                    Import map file
                  </Button>
                )}
              </>
            }
          />
          {versions.length === 0 ? (
            <p className="tx-wf-card-note" data-testid="wayfinding-no-versions">
              {guidanceText(MAP_NO_VERSIONS, mayWrite)}
            </p>
          ) : (
            <>
              {draftWaiting && (
                <p className="tx-wf-card-note" data-testid="wayfinding-draft-waiting">
                  {guidanceText(MAP_DRAFT_WAITING, mayPublish)}
                </p>
              )}
              <DataTable
                caption="Versions"
                columns={versionColumns}
                rows={versions}
                rowId={(version) => version.id}
                rowActions={canPublish || canRemove || canRead ? versionActions : undefined}
                rowTestId={(version) => `wayfinding-version-${version.id}`}
              />
            </>
          )}
        </Card>

        {canRead && (
          <PlaceListCard
            map={map}
            versions={versions}
            canWrite={canWrite}
            onSaved={keepChecked}
            onReread={reload}
          />
        )}

        <Card as="section" flush aria-labelledby="wayfinding-links-title">
          <CardHeader
            id="wayfinding-links-title"
            title={showOpens ? 'Opens by day' : 'Links'}
            description={
              showOpens
                ? 'Days follow the map’s site time zone, or UTC without a site. Days with no opens are not listed. Revoked links are included.'
                : 'Each link is an address with a code to print. Its opens are counted per day, with no detail of who opened it.'
            }
            actions={
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    setParams(showOpens ? {} : { opens: 'day' }, { replace: true });
                  }}
                >
                  {showOpens ? 'Back to links' : 'Opens by day'}
                </Button>
                {!showOpens && canLink && (
                  <Button
                    size="sm"
                    icon={Plus}
                    onClick={() => {
                      setMakingLink(map);
                    }}
                    data-testid="wayfinding-make-link"
                  >
                    Make link
                  </Button>
                )}
              </>
            }
          />
          {showOpens ? (
            map.siteId !== null && sites.state.status === 'loading' ? (
              <p className="tx-wf-card-note" role="status">
                Loading site time zone…
              </p>
            ) : map.siteId !== null && sites.state.status === 'error' ? (
              <ErrorNotice
                error={sites.state.error}
                title="The site time zone could not be loaded"
                onRetry={sites.reload}
              />
            ) : (
              <LinkOpensReport mapId={map.id} zone={siteZone ?? 'UTC'} />
            )
          ) : links.length === 0 ? (
            <p className="tx-wf-card-note" data-testid="wayfinding-no-links">
              {guidanceText(MAP_NO_LINKS, mayLink)}
            </p>
          ) : (
            <DataTable
              caption="Links"
              columns={linkColumns}
              rows={links}
              rowId={(link) => link.id}
              rowActions={linkActions}
              rowTestId={(link) => `wayfinding-link-${link.id}`}
            />
          )}
          {!showOpens && links.length > 0 && published === null && (
            <p className="tx-wf-card-note">
              No version is published, so every link answers that the map cannot be found.
            </p>
          )}
        </Card>

        <MapClosures map={map} sites={sites.state} onReread={reload} />
      </div>

      <MapDetailsDialog
        map={editing}
        titleEditable={canPublish}
        sites={sites.state}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={(saved) => {
          setData({ ...view, map: saved });
          // `setData` drops a read that was on its way (a Refresh, the read after an import): read
          // again, or what it was fetching would never show.
          reload();
        }}
        onReread={reload}
      />
      <ImportMapDialog
        map={importing}
        onClose={() => {
          setImporting(null);
        }}
        onImported={keepChecked}
        onReread={reload}
      />
      <PublishMapDialog
        map={map}
        nowPublishedAt={published?.publishedAt ?? null}
        lastSeen={lastSeenOf(versions, published)}
        nowImportedAt={published?.importedAt ?? null}
        target={publishing}
        links={links}
        zone={closureZone(siteZone ?? null)}
        onClose={() => {
          setPublishing(null);
        }}
        onPublished={() => {
          // What was said of the map before this publish is no longer so.
          setChanged(null);
          reload();
        }}
        onStale={reloadAfterStale}
        onReread={reload}
      />
      <CompareVersionDialog
        version={comparing}
        published={published}
        onClose={() => {
          setComparing(null);
        }}
      />
      <ExportMapDialog
        map={map}
        version={exporting}
        onClose={() => {
          setExporting(null);
        }}
      />
      <WithdrawMapDialog
        map={withdrawing}
        onClose={() => {
          setWithdrawing(null);
        }}
        onChanged={(answer) => {
          if (answer !== null) toast.success(`${answer.name} withdrawn`);
          setChanged(null);
          reload();
        }}
        onStale={reloadAfterStale}
        returnFocus="opener"
      />
      <DeleteMapDialog
        map={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(deleted) => {
          toast.success(`${deleted.name} deleted`);
          void navigate('/apps/wayfinding');
        }}
        onReread={reload}
        rowFocus="opener"
      />
      <CreateLinkDialog
        map={makingLink}
        places={publishedPlaces}
        onClose={() => {
          setMakingLink(null);
        }}
        onCreated={(link) => {
          reload();
          setShowingCode(link);
        }}
        onReread={reload}
      />
      <LinkCodeDialog
        link={showingCode}
        publicTitle={map.publicTitle}
        published={publishedCheck}
        onClose={() => {
          setShowingCode(null);
        }}
      />
      <RevokeLinkDialog
        link={revoking}
        onClose={() => {
          setRevoking(null);
        }}
        onRevoked={reload}
        returnFocus="opener"
      />
    </Page>
  );
}

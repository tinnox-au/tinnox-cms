import type { SiteDto, WayfindingClosureDto, WayfindingMapDto } from '@tinnox/contracts';
import { useCallback, useState } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { closureScreensNote, guidanceText, MAP_NO_CLOSURES } from '../../lib/guidance.ts';
import {
  CLOSURE_PHONES_NOTE,
  CLOSURES_WHILE_READ_ONLY,
  closuresWhileUnpublished,
  closesNothing,
  closingNotPossible,
  CLOSURE_REASON_LABELS,
  closureLines,
  closureMapOf,
  closureZone,
  zoneTime,
} from '../../lib/wayfindingClosures.ts';
import { useCan, useSession } from '../../session/AuthenticatedSession.tsx';
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  ErrorNotice,
  Skeleton,
  SkeletonGroup,
  StatusPill,
  useToast,
  type DataTableColumn,
} from '../../ui/index.ts';
import { Plus } from '../../ui/icons.ts';
import { AddClosureDialog } from './AddClosureDialog.tsx';
import { EndAllClosuresDialog } from './EndAllClosuresDialog.tsx';
import { EndClosureDialog } from './EndClosureDialog.tsx';
import './wayfinding.css';

export interface MapClosuresProps {
  readonly map: WayfindingMapDto;
  readonly sites: LoadState<readonly SiteDto[]>;
  /** Reads the map again, when an answer says another version was published. */
  readonly onReread: () => void;
}

/** A closure starts and ends by itself, so an open page reads the list again this often. */
const REFRESH_MS = 60_000;
/** Most names a row of the list writes out. */
const NAMED = 4;
/** Ended by hand before its start: it never closed anything. */
const calledOff = ({ clearedAt, startsAt }: WayfindingClosureDto): boolean =>
  clearedAt !== null && Date.parse(clearedAt) < Date.parse(startsAt);

/**
 * On a map's page: what is closed now, what is to come and what ended in the last days, with the
 * way to close something and to end it (plan step 5.2). Every member sees the list. Only a holder
 * of `map.write` reads the map's document, so a Viewer sees how many paths and lifts, not which.
 */
export function MapClosures({ map, sites, onReread }: MapClosuresProps) {
  const toast = useToast();
  const { features, licence } = useSession();
  const on = features.wayfinding;
  // Ending a closure and adding one are never refused for a licence (MIXED_KEY_REMOVALS:
  // 'POST /api/wayfinding/closures/:id/clear' and 'POST /api/wayfinding/maps/:id/closures'), so
  // both are offered while the organisation is read-only, and that is said.
  const canEnd = useCan('map.write', 'remove');
  const licensed = useCan('map.write');
  const readOnly = canEnd && !licensed;
  const canClose = canEnd && on && map.publishedVersionId !== null;
  // A member who holds the key and cannot close now is told why, not that an editor does it.
  const whyNot = !canEnd || canClose ? null : closingNotPossible(on, licence.held, readOnly);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<WayfindingClosureDto | null>(null);
  const [endingAll, setEndingAll] = useState<readonly WayfindingClosureDto[] | null>(null);

  const load = useCallback(
    (signal: AbortSignal) => api.listWayfindingClosures(map.id, signal),
    [map.id],
  );
  const { state, reload } = useLoad(load, REFRESH_MS);
  const items = state.status === 'ready' ? state.data.items : [];
  const standing = items.filter((closure) => closure.state !== 'ended');
  const canEndAll = canEnd && standing.length > 1;
  const canAdd = canClose && sites.status !== 'loading';

  // The document is read only when something is to be named or chosen: it can be large.
  const versionId = canEnd && (adding || items.length > 0) ? map.publishedVersionId : null;
  const loadChoices = useCallback(
    async (signal: AbortSignal) =>
      versionId === null
        ? null
        : {
            versionId,
            map: closureMapOf(await api.getWayfindingVersionDocument(map.id, versionId, signal)),
          },
    [map.id, versionId],
  );
  const read = useLoad(loadChoices);
  // An answer for the version before is not this version's: it still loads.
  const choices: LoadState<ReturnType<typeof closureMapOf> | null> =
    read.state.status !== 'ready'
      ? read.state
      : versionId !== null && read.state.data?.versionId !== versionId
        ? read.state.refreshError === null
          ? { status: 'loading' }
          : { status: 'error', error: read.state.refreshError }
        : { ...read.state, data: read.state.data?.map ?? null };
  const named = choices.status === 'ready' ? choices.data : null;

  const site =
    sites.status === 'ready' ? sites.data.find((item) => item.id === map.siteId) : undefined;
  const zone = closureZone(site?.timezone ?? null);

  const columns: readonly DataTableColumn<WayfindingClosureDto>[] = [
    {
      id: 'closed',
      header: 'Closed',
      grow: true,
      cell: (closure) => {
        const lines = closureLines(closure, named);
        return (
          <ul className="tx-wf-closure-names">
            {lines.slice(0, NAMED).map((line, index) => (
              <li key={index}>{line}</li>
            ))}
            {lines.length > NAMED && <li>and {String(lines.length - NAMED)} more</li>}
          </ul>
        );
      },
    },
    {
      id: 'reason',
      header: 'Reason',
      priority: 3,
      width: '150px',
      cell: (closure) => CLOSURE_REASON_LABELS[closure.reason],
    },
    {
      id: 'when',
      header: 'When',
      width: '220px',
      cell: (closure) =>
        calledOff(closure) && closure.clearedAt !== null ? (
          <>
            Was to start <time dateTime={closure.startsAt}>{zoneTime(closure.startsAt, zone)}</time>
            . Called off{' '}
            <time dateTime={closure.clearedAt}>{zoneTime(closure.clearedAt, zone)}</time>.
          </>
        ) : (
          <>
            <time dateTime={closure.startsAt}>{zoneTime(closure.startsAt, zone)}</time> to{' '}
            <time dateTime={closure.clearedAt ?? closure.endsAt}>
              {zoneTime(closure.clearedAt ?? closure.endsAt, zone)}
            </time>
          </>
        ),
    },
    {
      id: 'state',
      header: 'State',
      nowrap: true,
      // Leaves first on a phone: the times and the button say as much.
      priority: 2,
      cell: (closure) => {
        // In force by its times, and closing nothing: no version is published, or the published
        // one has none of its ways. The second is known only to who reads the map (`map.write`);
        // a Viewer reads the state the server gives.
        const idle =
          closure.state !== 'current'
            ? null
            : map.publishedVersionId === null
              ? 'No version published'
              : named !== null && closesNothing(closure, named)
                ? 'Not on the map now'
                : null;
        return (
          <StatusPill tone={closure.state === 'current' && idle === null ? 'warn' : 'neutral'}>
            {idle !== null
              ? idle
              : closure.state === 'current'
                ? 'Closed now'
                : closure.state === 'coming'
                  ? 'To come'
                  : closure.clearedAt === null
                    ? 'Ended'
                    : calledOff(closure)
                      ? 'Called off'
                      : 'Ended by hand'}
          </StatusPill>
        );
      },
    },
  ];

  return (
    <Card as="section" flush aria-labelledby="wayfinding-closures-title">
      <CardHeader
        id="wayfinding-closures-title"
        title="Closures"
        description="A path, a lift, stairs or a door that cannot be used for a time. No new version is published for it."
        actions={
          canAdd || canEndAll ? (
            <>
              {canEndAll && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEndingAll(standing);
                  }}
                  data-testid="wayfinding-closures-end-all"
                >
                  End all
                </Button>
              )}
              {canAdd && (
                <Button
                  size="sm"
                  icon={Plus}
                  onClick={() => {
                    setAdding(true);
                  }}
                  data-testid="wayfinding-close-something"
                >
                  Close something
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      {whyNot !== null && (
        <p className="tx-wf-card-note" data-testid="wayfinding-closures-why-not">
          {whyNot}
        </p>
      )}
      {map.publishedVersionId === null && standing.length > 0 && (
        <p className="tx-wf-card-note" data-testid="wayfinding-closures-unpublished">
          {closuresWhileUnpublished(licence.held)}
        </p>
      )}
      {readOnly && canClose && (
        <p className="tx-wf-card-note" data-testid="wayfinding-closures-read-only">
          {CLOSURES_WHILE_READ_ONLY}
        </p>
      )}
      {state.status === 'loading' && (
        <SkeletonGroup label="Loading closures">
          <Skeleton variant="block" height="80px" />
        </SkeletonGroup>
      )}
      {(state.status === 'error' || (state.status === 'ready' && state.refreshError !== null)) && (
        <ErrorNotice
          error={state.status === 'error' ? state.error : state.refreshError}
          title="The closures could not be read"
          onRetry={reload}
        />
      )}
      {choices.status === 'error' && items.length > 0 && (
        // Counts alone do not tell two closures apart: say so, and offer the read again.
        <ErrorNotice
          error={choices.error}
          title="What is closed could not be named"
          onRetry={read.reload}
        />
      )}
      {state.status === 'ready' &&
        (items.length === 0 ? (
          <p className="tx-wf-card-note" data-testid="wayfinding-no-closures">
            {whyNot === null ? guidanceText(MAP_NO_CLOSURES, canClose) : MAP_NO_CLOSURES.fact}
          </p>
        ) : (
          <DataTable
            caption="Closures"
            columns={columns}
            rows={items}
            rowId={(closure) => closure.id}
            rowActions={
              canEnd
                ? (closure) =>
                    closure.state === 'ended' ? null : (
                      <Button
                        size="sm"
                        onClick={() => {
                          setEnding(closure);
                        }}
                        data-testid="wayfinding-closure-end"
                      >
                        {closure.state === 'coming' ? 'Call off' : 'End now'}
                      </Button>
                    )
                : undefined
            }
            rowTestId={(closure) => `wayfinding-closure-${closure.id}`}
          />
        ))}
      <p className="tx-wf-card-note" data-testid="wayfinding-closures-note">
        {CLOSURE_PHONES_NOTE} {guidanceText(closureScreensNote(licence.held), canEnd)}
      </p>
      <AddClosureDialog
        map={adding ? map : null}
        choices={choices}
        closures={items}
        zone={zone}
        zoneOfSite={site !== undefined && zone === site.timezone}
        onClose={() => {
          setAdding(false);
        }}
        onAdded={(closure) => {
          toast.success(closure.state === 'coming' ? 'Closure planned' : 'Closed');
          reload();
        }}
        onReread={() => {
          reload();
          read.reload();
          onReread();
        }}
      />
      <EndClosureDialog
        closure={ending}
        map={named}
        published={map.publishedVersionId !== null}
        closures={items}
        zone={zone}
        onClose={() => {
          setEnding(null);
        }}
        onEnded={reload}
        returnFocus="opener"
      />
      <EndAllClosuresDialog
        closures={endingAll}
        map={named}
        published={map.publishedVersionId !== null}
        onClose={() => {
          setEndingAll(null);
        }}
        onEnded={reload}
      />
    </Card>
  );
}

import type { DisplayDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/index.ts';
import { useDraftSave, type Submitted } from '../../../hooks/useDraftSave.ts';
import { useHeldRows } from '../../../hooks/useHeldRows.ts';
import { useMenuHold } from '../../../hooks/useMenuHold.ts';
import { SCREENS_EMPTY } from '../../../lib/guidance.ts';
import {
  anyHasOtherContent,
  assignedContent,
  CONTENT_KIND_LABEL,
  CONTENT_REPLACED_NOTE,
  contentHref,
  playlistAssignmentPatch,
} from '../../../lib/assignedContent.ts';
import { runInSequence, type BulkOutcome } from '../../../lib/bulkOutcome.ts';
import { sendChanges } from '../../../lib/patchOf.ts';
import { formatCount, pluralCount } from '../../../lib/dashboard.ts';
import { heldParkedCount } from '../../../lib/licence.ts';
import { applyListView, DEFAULT_PAGE_SIZE, type SortState } from '../../../lib/listView.ts';
import {
  assignedDetail,
  assignedMessage,
  buildScreenRows,
  canvasLabel,
  commonPlaylistId,
  countByStatusFilter,
  formatStatusFilter,
  matchesStatusFilter,
  parseListView,
  parseStatusFilter,
  parkingSoonOf,
  pushMarkerFor,
  SCREEN_SORT_ACCESSORS,
  SCREEN_STATUS_FILTER_HINTS,
  SCREEN_STATUS_FILTER_LABELS,
  SCREEN_STATUS_FILTERS,
  screenSearchTexts,
  screensLabel,
  screensToAssign,
  toggleStatusFilter,
  whatToShowNote,
  whatToShowTitle,
  type ScreenListView,
  type ScreenRow,
  type ScreenStatusFilter,
} from '../../../lib/screensList.ts';
import { pairAgainLimit } from '../../../lib/licence.ts';
import { PUSH_NOT_ALLOWED, pushButtonLabel } from '../../../lib/pushDialog.ts';
import { revokeOutcomeText } from '../../../lib/screenDetail.ts';
import {
  isWriteUnconfirmed,
  writeFailureOf,
  type SaveFailure,
  type WriteErrorWords,
} from '../../../lib/writeFailure.ts';
import { pruneSelection, selectedRows, setMany, toggleOne } from '../../../lib/selection.ts';
import { matchesTagFilter } from '../../../lib/tagColours.ts';
import {
  LayoutGrid,
  List,
  ListVideo,
  Monitor,
  Plus,
  RefreshCw,
  SearchX,
  Send,
  Tags,
  Trash,
} from '../../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Chip,
  ConfirmDialog,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorNotice,
  IconButton,
  NameCell,
  Pagination,
  SearchField,
  Segmented,
  SelectionBar,
  Skeleton,
  SkeletonGroup,
  Tile,
  TileGrid,
  TileSkeleton,
  Truncate,
  useToast,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { useCan, useRefreshSession, useSession } from '../../../session/AuthenticatedSession.tsx';
import { Page } from '../../../shell/Page.tsx';
import { useMediaQuery } from '../../../shell/useMediaQuery.ts';
import { usePush } from '../../push/PushContext.tsx';
import {
  elementByTestId,
  Guidance,
  PlaylistPickerDialog,
  PushStatePill,
  rowByTestId,
  ScreenStatusPill,
  TagChips,
  TagFilter,
  TagsDialog,
  useTags,
} from '../../shared/index.ts';
import { DeleteScreenDialog, type ScreenToDelete } from '../DeleteScreenDialog.tsx';
import { DeleteScreensDialog } from './DeleteScreensDialog.tsx';
import { ScreenFrame } from './ScreenFrame.tsx';
import { AssignFailureNotice, PartialNotice, type AssignFailure } from './ScreenNotices.tsx';
import { ScreenLicencePills } from '../../shared/ScreenLicencePills.tsx';
import {
  OverScreenLimitNotice,
  ParkingSoonNotice,
  ScreenLicencesLine,
} from './ScreenLicencesLine.tsx';
import { ScreenRowMenu } from './ScreenRowMenu.tsx';
import { SendEmergencyButton } from '../../emergency/parts.tsx';
import './screensList.css';
import { useScreensData } from './useScreensData.ts';

const DEFAULT_SORT: SortState = { columnId: 'name', direction: 'asc' };

/** Under 640 px, where a list page's search and filters take the filter row's first line (layout.css). */
const PHONE_QUERY = '(max-width: 639px)';

const VIEW_OPTIONS = [
  { value: 'list', label: 'List', icon: List },
  { value: 'grid', label: 'Grid', icon: LayoutGrid },
] as const;

interface AssignState {
  readonly open: boolean;
  /** Kept after closing, so the dialog's words do not change while it leaves. */
  readonly targets: readonly DisplayDto[];
}

/** What the last assignment left to show: a refusal in the dialog, or the failure notice. */
interface AssignDraft {
  /** One screen was refused: shown in the dialog, which stays open. */
  readonly dialogFailure: SaveFailure | null;
  /** Several screens, some refused, or a lost answer: the notice above the list, "Try again". */
  readonly failure: AssignFailure | null;
}

/** What one press of "Assign" in the dialog, or "Try again" in the notice, sends. */
interface AssignRun {
  readonly todo: readonly DisplayDto[];
  /** Null removes the playlist ("No playlist"). */
  readonly playlist: { readonly id: string; readonly name: string } | null;
  /** One screen was chosen: a refusal is shown in the dialog. */
  readonly single: boolean;
  /**
   * Every chosen screen, to push to once each has the playlist; null for "Assign only" and for a
   * retry: that runs on the page, which can be left or have the push dialog open when it answers.
   */
  readonly pushTo: readonly string[] | null;
  /** The notice whose screens are tried again; null for a press in the dialog. */
  readonly retryOf: AssignFailure | null;
}

type AssignOutcome = BulkOutcome<DisplayDto, DisplayDto>;

const NO_ASSIGN_RESULT: AssignDraft = { dialogFailure: null, failure: null };
const assignResultOf = (stored: AssignDraft) => stored;
const nothingUnsaved = () => false;

/** An answer was lost, so a screen may have changed: the list is read again (SCR-11). */
const answerLost = ({ failed }: AssignOutcome) =>
  failed.some((failure) => isWriteUnconfirmed(failure.error));

/**
 * One screen was refused: the dialog stays open and says so. Not after a lost answer: what the
 * dialog knows of the screen may be old by then.
 */
const staysOpen = (outcome: AssignOutcome, run: AssignRun) =>
  run.single && run.retryOf === null && outcome.failed.length > 0 && !answerLost(outcome);

/** What the dialog and the notice show once a run has answered. */
function afterAssign(outcome: AssignOutcome, run: AssignRun): AssignDraft {
  if (run.retryOf !== null) {
    const doneCount = run.retryOf.doneCount + outcome.done.length;
    return {
      dialogFailure: null,
      failure:
        outcome.failed.length === 0
          ? null
          : {
              ...run.retryOf,
              failed: outcome.failed,
              doneCount,
              unsure: run.retryOf.unsure || answerLost(outcome),
            },
    };
  }
  const first = outcome.failed[0];
  if (first === undefined) return NO_ASSIGN_RESULT;
  if (staysOpen(outcome, run)) return { dialogFailure: writeFailureOf(first.error), failure: null };
  return {
    dialogFailure: null,
    failure: {
      playlist: run.playlist,
      failed: outcome.failed,
      doneCount: outcome.done.length,
      total: run.todo.length,
      push: run.pushTo !== null,
      unsure: answerLost(outcome),
    },
  };
}

interface TagsState {
  readonly open: boolean;
  readonly targets: readonly DisplayDto[];
}

interface RevokeState {
  readonly open: boolean;
  readonly target: DisplayDto | null;
  readonly busy: boolean;
}

interface RevokeOutcome {
  readonly name: string;
  /** What the revocation did, from revokeOutcomeText. */
  readonly text: string;
}

/** What the picker says of an assignment to one screen that did not go through. */
const ASSIGN_WORDS: WriteErrorWords = {
  refused: 'The playlist was not assigned',
  unconfirmed: 'The assignment could not be confirmed',
  reread:
    'The list of screens is read again and shows what is assigned now: check it before you assign again.',
};

function rowId(row: ScreenRow): string {
  return row.display.id;
}

/** A deleted screen that an open menu keeps on view: nothing is known of its status any more. */
function statusUnknown(row: ScreenRow): ScreenRow {
  return { ...row, view: null, statusKind: null };
}

/** What the delete dialogs need of a row; `paired` also counts the latest status. */
function toDelete(row: ScreenRow): ScreenToDelete {
  return { id: row.display.id, name: row.display.name, paired: row.paired };
}

/**
 * The screens list (docs/portal-v2/stage-a.md, 3.6): search, status and tag filters, a table
 * or a grid of canvas-shaped tiles, and the actions on one screen or on the ticked ones.
 * The status of every screen is what its player last reported and is read again every ten
 * seconds; the age of each report keeps counting in between.
 */
export function ScreensList() {
  const data = useScreensData();
  const { displays, sites, statuses, reloadDisplays, reloadSites, reloadStatuses, mergeDisplays } =
    data;
  const tags = useTags('display');
  const { plan, planError, refresh: refreshPush, openDialog: openPushDialog } = usePush();
  const refreshSession = useRefreshSession();
  const { licence } = useSession();
  const toast = useToast();
  const canSetup = useCan('screen.setup');
  // On a phone Add screen follows the search in the markup, so it shares the search's line
  // and comes next in the tab order too (styles/layout.css, the filter row); from 640 px it
  // ends the row. The link is drawn anew when the window crosses 640 px, so if it has focus
  // just then (a phone turned on its side), focus goes back to the page: accepted, as rare and
  // recoverable.
  const phone = useMediaQuery(PHONE_QUERY);
  const canSendEmergency = useCan('emergency.trigger');
  const canAssign = useCan('screen.assign');
  const canPush = useCan('push.publish');
  const canDetails = useCan('screen.details');
  // The list offers no pairing, only revoking a player: a removal, which a read-only
  // organisation may still make (licence spec 6.1; MIXED_KEY_REMOVALS['screen.pair']).
  const canRevoke = useCan('screen.pair', 'remove');
  // Deleting a screen is the setup key's, like adding one (stage-c-roles-decision.md); a removal,
  // so a read-only organisation may still delete one (MIXED_KEY_REMOVALS['screen.setup']).
  const canDelete = useCan('screen.setup', 'remove');
  // Selection is offered while one bulk action is left; the row menu while one row action is.
  const canSelect = canAssign || canDetails || canPush || canDelete;
  const hasRowMenu = canSelect || canRevoke || canDelete;

  const [params, setParams] = useSearchParams();
  const statusParam = params.get('status');
  const statusFilter = useMemo(() => parseStatusFilter(statusParam), [statusParam]);
  const view = parseListView(params.get('view'));

  const [query, setQuery] = useState('');
  const [tagFilterRaw, setTagFilter] = useState<ReadonlySet<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(DEFAULT_SORT);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [selectedRaw, setSelected] = useState<ReadonlySet<string>>(new Set());

  const [assign, setAssign] = useState<AssignState>({ open: false, targets: [] });
  // The list's copies of the screens whose assignment got no answer: what they say is assigned is
  // from before it. A read, or an answer, puts a new copy in the list.
  const [unread, setUnread] = useState<ReadonlySet<DisplayDto>>(new Set());
  // Assigning a playlist to the chosen screens: one save, a PATCH per screen one after another;
  // a screen that was refused is part of the answer, not a rejection (adoption plan step 41).
  const assignment = useDraftSave({
    name: null,
    saved: NO_ASSIGN_RESULT,
    draftOf: assignResultOf,
    isDirty: nothingUnsaved,
    guard: 'pending',
    save: ({ value }: Submitted<AssignDraft, AssignDraft, AssignRun>) =>
      runInSequence(value.todo, (display) =>
        sendChanges(
          // Compared already, by screensToAssign.
          playlistAssignmentPatch(null, value.playlist?.id ?? null),
          (patch) => api.patchDisplay(display.id, patch),
          display,
        ),
      ),
    draftAfterSave: (outcome, { value }) => afterAssign(outcome, value),
    // What is waiting to be pushed has changed, also when the page was left.
    onSavedAnywhere: (outcome) => {
      if (outcome.done.length > 0 || answerLost(outcome)) refreshPush();
    },
    onSaved: (outcome, { value }) => {
      if (outcome.done.length > 0) mergeDisplays(outcome.done.map((entry) => entry.result));
      if (answerLost(outcome)) {
        const lost = new Set(
          outcome.failed
            .filter(({ error }) => isWriteUnconfirmed(error))
            .map(({ item }) => item.id),
        );
        const listed = displays.status === 'ready' ? displays.data : [];
        setUnread((known) => new Set(listed.filter((one) => lost.has(one.id) || known.has(one))));
        reloadDisplays();
      }
      const { playlist, pushTo } = value;
      if (value.retryOf === null && !staysOpen(outcome, value)) {
        setAssign((state) => ({ ...state, open: false }));
      }
      if (outcome.failed.length > 0) return;
      if (playlist !== null && pushTo !== null) {
        if (canPush) {
          openPushDialog({
            only: pushTo,
            preselect: pushTo,
            send: { kind: 'playlist', id: playlist.id },
          });
        } else {
          toast.info(assignedMessage(outcome.done.length, playlist.name), {
            detail: PUSH_NOT_ALLOWED,
          });
        }
        // A screen the list says has it was not assigned; someone else may have changed it since.
        if (outcome.done.length < pushTo.length) reloadDisplays();
        return;
      }
      // "No playlist" leaves a schedule or a layout in place (the API clears only the kind it
      // is sent). The list's copy may predate one assigned elsewhere: then nothing was removed.
      const kept =
        playlist === null
          ? outcome.done
              .map((entry) => ({
                name: entry.result.name,
                kind: assignedContent(entry.result)?.kind,
              }))
              .find((entry) => entry.kind !== undefined)
          : undefined;
      if (kept?.kind !== undefined) {
        toast.info(`${kept.name} now has a ${kept.kind}`, {
          detail: `Its ${kept.kind} stays assigned. To remove it, use "Remove content" on the screen's page.`,
        });
        return;
      }
      if (value.retryOf !== null) {
        const doneCount = value.retryOf.doneCount + outcome.done.length;
        toast.success(assignedMessage(doneCount, playlist?.name ?? null), {
          detail: assignedDetail(playlist?.name ?? null, doneCount),
        });
        return;
      }
      toast.success(
        assignedMessage(
          outcome.done.map((entry) => entry.item),
          playlist?.name ?? null,
        ),
        { detail: assignedDetail(playlist?.name ?? null, outcome.done.length) },
      );
    },
    // Each screen's failure is part of the answer; this is for a run that could not finish.
    reread: reloadDisplays,
  });
  const assignFailure = assignment.draft.failure;
  const [tagsDialog, setTagsDialog] = useState<TagsState>({ open: false, targets: [] });
  const [revoke, setRevoke] = useState<RevokeState>({ open: false, target: null, busy: false });
  const [revokeOutcome, setRevokeOutcome] = useState<RevokeOutcome | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScreenToDelete | null>(null);
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<readonly ScreenToDelete[] | null>(
    null,
  );
  const [revokeFailure, setRevokeFailure] = useState<{
    readonly name: string;
    readonly failure: SaveFailure;
  } | null>(null);

  const displayList = displays.status === 'ready' ? displays.data : null;
  const siteList = sites.status === 'ready' ? sites.data : null;
  const statusList = statuses.status === 'ready' ? statuses.data : null;
  const statusFetchedAt = statuses.status === 'ready' ? statuses.fetchedAt : undefined;

  const rows = useMemo(
    () =>
      buildScreenRows({
        displays: displayList ?? [],
        sites: siteList,
        statuses: statusList,
        plan,
      }),
    [displayList, siteList, statusList, plan],
  );

  // The screens a coming drop of the limit will park, in the list's order (section 3.10); null
  // when the statuses could not be loaded, so the notice falls back to the session's count.
  const statusesFailed = statuses.status === 'error';
  const parkingSoon = useMemo(
    () => (statusesFailed ? null : parkingSoonOf(rows)),
    [statusesFailed, rows],
  );

  // How many parked screens show the holding screen now, for the parked notice; null until the
  // statuses are known, so the notice gives no count rather than a wrong one (decision 22).
  const heldParked = useMemo(
    () => (statusList === null ? null : heldParkedCount(statusList)),
    [statusList],
  );

  // A tag that was deleted somewhere else stops filtering.
  const tagFilter = useMemo(
    () => (tags.status === 'ready' ? pruneSelection(tagFilterRaw, tags.byId.keys()) : tagFilterRaw),
    [tagFilterRaw, tags.status, tags.byId],
  );
  const list = useMemo(
    () =>
      applyListView(rows, {
        search: { query, texts: screenSearchTexts },
        filters: [
          (row) => matchesStatusFilter(row.statusKind, statusFilter),
          (row) => matchesTagFilter(row.display.tagIds, tagFilter),
        ],
        sort,
        accessors: SCREEN_SORT_ACCESSORS,
        page,
        pageSize,
      }),
    [rows, query, statusFilter, tagFilter, sort, page, pageSize],
  );
  // The ticked tags, not the ones left of them: an answer about the tags is no choice.
  const choices = useMemo(
    () => ({ query, statusFilter, tagFilterRaw, sort, page, pageSize }),
    [query, statusFilter, tagFilterRaw, sort, page, pageSize],
  );
  const { shownRows, onMenuOpenChange: holdRows } = useHeldRows(
    rows,
    list,
    rowId,
    choices,
    statusUnknown,
  );

  // Screens that are no longer listed (gone, or hidden by the search, status or tag filter)
  // leave the selection, as in the media library: the selection bar and every bulk action
  // only ever count and act on screens the operator can see. Ticks on other pages stay,
  // because `matched` covers every page.
  const matchedIds = useMemo(() => new Set(list.matched.map(rowId)), [list.matched]);
  const selected = useMemo(
    () => (displayList === null ? selectedRaw : pruneSelection(selectedRaw, matchedIds)),
    [selectedRaw, displayList, matchedIds],
  );

  const statusCounts = useMemo(
    // No counts until both the screens and their statuses are known: never a misleading 0.
    () => (statusList === null || displayList === null ? null : countByStatusFilter(rows)),
    [rows, statusList, displayList],
  );

  // What comes and goes by itself above the rows would move them, and an open menu with them.
  // What the person caused (an assignment, a revoke) is not in here: it shows at once.
  const {
    shown: above,
    onMenuOpenChange: holdAbove,
    release: showAbove,
  } = useMenuHold({
    licence,
    heldParked,
    parkingSoon,
    displays,
    statuses,
    sites,
    planError,
    tags,
    // One more digit in a count can wrap the line of chips.
    statusCounts,
    total: rows.length,
  });
  // Of the tags only the first answer waits. Later ones show at once: a tag that was deleted
  // elsewhere must not stay as a filter.
  const filterTags = above.tags.status === 'loading' ? above.tags : tags;
  const onMenuOpenChange = useCallback(
    (open: boolean) => {
      holdRows(open);
      holdAbove(open);
    },
    [holdRows, holdAbove],
  );

  const setParam = useCallback(
    (name: string, value: string | null) => {
      // Built from the address itself: the router's functional updater hands over the
      // last rendered params, so two quick changes in a row would undo the first.
      const next = new URLSearchParams(window.location.search);
      if (value === null) next.delete(name);
      else next.set(name, value);
      setParams(next, { replace: true });
    },
    [setParams],
  );

  const setStatusFilter = (next: ReadonlySet<ScreenStatusFilter>) => {
    setParam('status', formatStatusFilter(next));
    setPage(1);
  };

  const setView = (next: ScreenListView) => {
    setParam('view', next === 'grid' ? 'grid' : null);
  };

  const filtering = query.trim() !== '' || statusFilter.size > 0 || tagFilter.size > 0;
  const clearFilters = () => {
    setQuery('');
    setTagFilter(new Set());
    setStatusFilter(new Set());
    // The button that calls this goes with the filters.
    elementByTestId('screens-search')()?.focus();
  };

  /** Reads all that a revoked player or a deleted screen changes, the licence's count included. */
  const refreshScreens = () => {
    // The person asked for it, or caused it: a parked notice that is over goes at once.
    showAbove();
    // Statuses with the list: a stale status naming the screen would reload the list again.
    reloadDisplays();
    reloadStatuses();
    refreshPush();
    refreshSession();
  };

  const refreshAll = () => {
    refreshScreens();
    if (sites.status !== 'ready') reloadSites();
    tags.reload();
  };

  // ---- Assign content -------------------------------------------------------------------

  const openAssign = (targets: readonly DisplayDto[]) => {
    if (targets.length === 0) return;
    setAssign({ open: true, targets });
    // A refusal shown in the dialog before goes with the opening it was about.
    assignment.edit({ ...assignment.draft, dialogFailure: null });
  };

  // As the list has them now: it may have been read again since the dialog opened.
  const assignTargets = assign.targets.map(
    (target) => displayList?.find((display) => display.id === target.id) ?? target,
  );

  const confirmAssign = (playlist: PlaylistSummaryDto | null, push: boolean) => {
    const targets = assignTargets;
    const todo = screensToAssign(targets, playlist?.id ?? null, unread);
    if (todo.length === 0 && !push) {
      // Every screen already has this choice: there is nothing to send and nothing to report.
      setAssign((state) => ({ ...state, open: false }));
      return;
    }
    // A new run replaces what the last one left, the failure notice included.
    if (!assignment.edit(NO_ASSIGN_RESULT)) return;
    assignment.submit({
      todo,
      playlist: playlist === null ? null : { id: playlist.id, name: playlist.name },
      single: targets.length === 1,
      pushTo: push ? targets.map((display) => display.id) : null,
      retryOf: null,
    });
  };

  const retryAssign = () => {
    const failure = assignFailure;
    if (failure === null) return;
    assignment.submit({
      todo: failure.failed.map((entry) => entry.item),
      playlist: failure.playlist,
      single: false,
      pushTo: null,
      retryOf: failure,
    });
  };

  const assignSingle = assignTargets.length === 1 ? (assignTargets[0] ?? null) : null;
  const assignCurrentId = assignTargets.some((display) => unread.has(display))
    ? undefined
    : commonPlaylistId(assignTargets);
  const replacedNote = anyHasOtherContent(assignTargets, 'playlist')
    ? ` ${CONTENT_REPLACED_NOTE.playlist}`
    : '';

  // ---- Push, tags, revoke ---------------------------------------------------------------

  const pushTo = (targets: readonly DisplayDto[]) => {
    if (targets.length === 0) return;
    const ids = targets.map((display) => display.id);
    openPushDialog({ only: ids, preselect: ids });
  };

  const openTags = (targets: readonly DisplayDto[]) => {
    if (targets.length === 0) return;
    setTagsDialog({ open: true, targets });
  };

  const askRevoke = (display: DisplayDto) => {
    setRevoke({ open: true, target: display, busy: false });
  };

  const confirmRevoke = () => {
    const target = revoke.target;
    if (target === null || revoke.busy) return;
    setRevoke((state) => ({ ...state, busy: true }));
    setRevokeFailure(null);
    setRevokeOutcome(null);
    api
      .revokePlayer(target.id)
      .then((result) => {
        setRevokeOutcome({
          name: target.name,
          text: revokeOutcomeText(result.revokedRegistrationId, result.cancelledPairingCount),
        });
        refreshScreens();
      })
      .catch((error: unknown) => {
        const failure = writeFailureOf(error);
        setRevokeFailure({ name: target.name, failure });
        // The player may or may not have been revoked: the list says which (SCR-11).
        if (failure.kind === 'unconfirmed') refreshScreens();
      })
      .finally(() => {
        setRevoke((state) => ({ ...state, open: false, busy: false }));
      });
  };

  const selectedDisplays = (): DisplayDto[] =>
    selectedRows(list.matched, selected, rowId).map((row) => row.display);

  // ---- Cells ----------------------------------------------------------------------------

  const statusCell = (row: ScreenRow) => (
    <>
      <ScreenStatusPill
        view={row.view}
        fetchedAt={statusFetchedAt}
        loading={statuses.status === 'loading'}
        testId="screens-status"
      />{' '}
      <ScreenLicencePills view={row.view} testId="screens-licence-pills" />
    </>
  );

  const contentCell = (row: ScreenRow) => {
    const content = assignedContent(row.display);
    // A playlist reads as its name alone; a schedule or a layout says which it is.
    const label =
      content === null
        ? ''
        : content.kind === 'playlist'
          ? content.name
          : `${CONTENT_KIND_LABEL[content.kind]}: ${content.name}`;
    const marker = pushMarkerFor(row);
    return (
      <span className="tx-screens-content" data-testid="screens-content">
        {content !== null ? (
          <Truncate
            as={Link}
            className="tx-screens-content__link"
            to={contentHref(content.kind, content.id)}
          >
            {label}
          </Truncate>
        ) : (
          <span className="tx-muted">Nothing assigned</span>
        )}
        {marker !== null && <PushStatePill state={marker} testId="screens-push-state" />}
      </span>
    );
  };

  const siteCell = (row: ScreenRow) => {
    if (row.siteName !== null) return <span className="tx-muted">{row.siteName}</span>;
    if (sites.status === 'loading') return <Skeleton width="96px" />;
    return <span className="tx-muted">Not loaded</span>;
  };

  const menuFor = (row: ScreenRow) => (
    <ScreenRowMenu
      row={row}
      onMenuOpenChange={onMenuOpenChange}
      onAssign={
        canAssign
          ? (display) => {
              openAssign([display]);
            }
          : undefined
      }
      onPush={
        canPush
          ? (display) => {
              pushTo([display]);
            }
          : undefined
      }
      onEditTags={
        canDetails
          ? (display) => {
              openTags([display]);
            }
          : undefined
      }
      onRevoke={canRevoke ? askRevoke : undefined}
      onDelete={
        canDelete
          ? () => {
              setDeleteTarget(toDelete(row));
            }
          : undefined
      }
    />
  );

  // In the same place in the empty state, so deleting the last screen keeps it mounted.
  const deleteDialog = (
    <DeleteScreenDialog
      screen={deleteTarget}
      onClose={() => {
        setDeleteTarget(null);
      }}
      onDeleted={(display, alreadyGone) => {
        refreshScreens();
        if (alreadyGone) toast.info(`${display.name} was already deleted`);
        else toast.success(`${display.name} deleted`);
      }}
      // The server may have deleted it: the list shows what is true now.
      onUnsure={refreshScreens}
      rowFocus={{
        mode: 'row',
        order: shownRows.map(rowId),
        row: rowByTestId('screens-row-', 'screens-tile-'),
        primary: elementByTestId('screens-add'),
      }}
    />
  );

  // The selection bar's delete; mounted beside the row delete, empty state included.
  const bulkDeleteDialog = (
    <DeleteScreensDialog
      targets={bulkDeleteTargets}
      onClose={() => {
        setBulkDeleteTargets(null);
      }}
      onDeleted={(ids) => {
        setSelected((current) => setMany(current, ids, false));
        refreshScreens();
      }}
      rowFocus={{
        mode: 'bulk',
        order: shownRows.map(rowId),
        row: rowByTestId('screens-row-', 'screens-tile-'),
        primary: elementByTestId('screens-add'),
      }}
    />
  );

  const columns: readonly DataTableColumn<ScreenRow>[] = [
    {
      id: 'name',
      header: 'Name',
      sortable: true,
      grow: true,
      cell: (row) => (
        <NameCell
          name={row.display.name}
          to={`/screens/${row.display.id}`}
          media={<ScreenFrame display={row.display} size="lead" />}
          meta={row.display.description ?? undefined}
        />
      ),
    },
    // A fixed width: the age text ('Last report 59 minutes ago') changes length while the page is
    // open, and the measured fit must not flip Site and Canvas with it. On a phone the age wraps
    // (shared.css), so it cannot widen the column, and the column gives up width with the
    // table's other fixed columns before the table scrolls (ui/DataTable.tsx).
    {
      id: 'status',
      header: 'Status',
      sortable: true,
      width: '184px',
      cell: statusCell,
    },
    {
      id: 'content',
      header: 'Content',
      sortable: true,
      priority: 2,
      // Capped at 216 px, so the name keeps more of a wide table (PR 173 had 248 px).
      width: 'clamp(184px, 20cqi, 216px)',
      cell: contentCell,
    },
    // Tags outlast Site and Canvas: at 1280 and 1366 px the tags still show (section 3.6).
    { id: 'site', header: 'Site', sortable: true, nowrap: true, priority: 4, cell: siteCell },
    {
      id: 'canvas',
      header: 'Canvas',
      sortable: true,
      numeric: true,
      priority: 4,
      cell: (row) => <span className="tx-muted">{canvasLabel(row.display)}</span>,
    },
    {
      id: 'tags',
      header: 'Tags',
      priority: 3,
      width: '176px',
      cell: (row) => <TagChips tags={tags} tagIds={row.display.tagIds} max={1} oneLine />,
    },
  ];

  // Only once the list is known: an empty list swaps the filter row for the empty state's own
  // link, and a press on this one, focused while loading, would land on nothing.
  const addScreen =
    canSetup && displays.status === 'ready' ? (
      <ButtonLink variant="primary" to="/screens/new" icon={Plus} data-testid="screens-add">
        Add screen
      </ButtonLink>
    ) : null;

  // ---- States ---------------------------------------------------------------------------

  if (displays.status === 'error') {
    return (
      <Page title="Screens">
        <div className="tx-stack">
          {/* The licence banner leaves these to this page (LicenceBanner.tsx). */}
          <OverScreenLimitNotice licence={licence} held={heldParked} />
          <ParkingSoonNotice licence={licence} soon={null} />
          <ErrorNotice
            error={displays.error}
            title="The screens could not be loaded"
            onRetry={reloadDisplays}
          />
        </div>
      </Page>
    );
  }

  const loading = displays.status === 'loading';
  const statusFilterWaiting = statusFilter.size > 0 && statusList === null;
  const tableLoading = loading || (statusFilterWaiting && statuses.status === 'loading');

  if (!loading && rows.length === 0) {
    return (
      <Page title="Screens" subtitle={<ScreenLicencesLine />}>
        <div className="tx-stack" data-testid="screens-empty">
          {displays.refreshError !== null && (
            <ErrorNotice
              error={displays.refreshError}
              title="The list could not be refreshed"
              onRetry={reloadDisplays}
            />
          )}
          <EmptyState
            icon={Monitor}
            title="No screens yet"
            action={
              canSetup ? (
                <ButtonLink
                  variant="primary"
                  size="lg"
                  to="/screens/new"
                  icon={Plus}
                  data-testid="screens-add"
                >
                  Add screen
                </ButtonLink>
              ) : undefined
            }
          >
            <Guidance text={SCREENS_EMPTY} permission="screen.setup" />
          </EmptyState>
        </div>
        {deleteDialog}
        {bulkDeleteDialog}
      </Page>
    );
  }

  const empty =
    statusFilterWaiting && statuses.status === 'error' ? (
      <EmptyState
        variant="inline"
        icon={SearchX}
        title="Status is not known"
        action={
          <Button variant="secondary" onClick={clearFilters} data-testid="screens-clear-filters">
            Clear filters
          </Button>
        }
      >
        The list cannot be filtered by status until the status of the screens has loaded.
      </EmptyState>
    ) : (
      <EmptyState
        variant="inline"
        icon={SearchX}
        title="No screen matches"
        action={
          <Button variant="secondary" onClick={clearFilters} data-testid="screens-clear-filters">
            Clear filters
          </Button>
        }
      >
        No screen fits the search and filters that are set.
      </EmptyState>
    );

  const pagination = (
    <Pagination
      info={list.info}
      onPageChange={setPage}
      onPageSizeChange={(size) => {
        setPageSize(size);
        setPage(1);
      }}
    />
  );

  const countText = tableLoading
    ? 'Loading screens'
    : statusFilterWaiting
      ? pluralCount(list.total, 'screen')
      : filtering
        ? `${formatCount(list.matched.length)} of ${pluralCount(list.total, 'screen')}, as each player last reported.`
        : `${pluralCount(list.total, 'screen')}, as each player last reported.`;

  return (
    <Page
      title="Screens"
      subtitle={
        <>
          <span aria-live="polite" data-testid="screens-count">
            {countText}
          </span>{' '}
          <ScreenLicencesLine />
        </>
      }
      actions={canSendEmergency ? <SendEmergencyButton /> : undefined}
    >
      <div className="tx-stack tx-screens">
        <OverScreenLimitNotice licence={above.licence} held={above.heldParked} />
        <ParkingSoonNotice licence={above.licence} soon={above.parkingSoon} />
        {above.displays.status === 'ready' && above.displays.refreshError !== null && (
          <ErrorNotice
            error={above.displays.refreshError}
            title="The list could not be refreshed"
            onRetry={reloadDisplays}
          />
        )}
        {above.statuses.status === 'error' && (
          <div data-testid="screens-status-error">
            <ErrorNotice
              error={above.statuses.error}
              title="The status of the screens could not be loaded"
              onRetry={reloadStatuses}
            />
          </div>
        )}
        {above.statuses.status === 'ready' && above.statuses.refreshError !== null && (
          <PartialNotice
            testId="screens-status-stale"
            title="The status could not be refreshed"
            note="The list shows what was last received, and the age of each report keeps counting."
            error={above.statuses.refreshError}
            onRetry={reloadStatuses}
          />
        )}
        {above.sites.status === 'error' && (
          <PartialNotice
            testId="screens-sites-error"
            title="The sites could not be loaded"
            note="The screens are listed without their site."
            error={above.sites.error}
            onRetry={reloadSites}
          />
        )}
        {above.planError !== null && (
          <PartialNotice
            testId="screens-plan-error"
            title="The push state could not be read"
            note="The Content column may not show which screens have changes waiting."
            error={above.planError}
            onRetry={refreshPush}
          />
        )}
        {assignFailure !== null && (
          <AssignFailureNotice
            failure={assignFailure}
            retrying={assignment.pending}
            onRetry={retryAssign}
            onDismiss={assignment.discard}
          />
        )}
        {revokeFailure !== null && (
          <WriteErrorNotice
            failure={revokeFailure.failure}
            refused={`The player of ${revokeFailure.name} was not revoked`}
            unconfirmed={`Revoking the player of ${revokeFailure.name} could not be confirmed`}
            reread="The list is read again: check whether the screen still has a player before you revoke it again."
            onDismiss={() => {
              setRevokeFailure(null);
            }}
          />
        )}
        {revokeOutcome !== null && (
          <div data-testid="screens-revoke-result">
            <Banner
              tone="info"
              live="polite"
              title={revokeOutcome.name}
              onDismiss={() => {
                setRevokeOutcome(null);
              }}
            >
              <p>{revokeOutcome.text}</p>
            </Banner>
          </div>
        )}

        <div className="tx-filter-row">
          <div className="tx-filter-row__filters">
            <SearchField
              label="Search screens"
              value={query}
              onChange={(next) => {
                setQuery(next);
                setPage(1);
              }}
              data-testid="screens-search"
            />
            {phone && addScreen}
            <div
              className="tx-screens-status"
              role="group"
              aria-label="Filter by status"
              data-testid="screens-status-filter"
            >
              <span className="tx-screens-chip" data-testid="screens-status-all">
                <Chip
                  title="All"
                  selected={statusFilter.size === 0}
                  onToggle={() => {
                    setStatusFilter(new Set());
                  }}
                >
                  All
                  {above.statusCounts !== null && (
                    <>
                      <span className="tx-visually-hidden">, </span>
                      <span className="tx-screens-chip__count">{above.total}</span>
                    </>
                  )}
                </Chip>
              </span>
              {SCREEN_STATUS_FILTERS.map((value) => (
                <span
                  key={value}
                  className="tx-screens-chip"
                  title={SCREEN_STATUS_FILTER_HINTS[value]}
                  data-testid={`screens-status-${value.replace('_', '-')}`}
                >
                  <Chip
                    title={`${SCREEN_STATUS_FILTER_LABELS[value]}: ${SCREEN_STATUS_FILTER_HINTS[value]}`}
                    selected={statusFilter.has(value)}
                    onToggle={(on) => {
                      setStatusFilter(toggleStatusFilter(statusFilter, value, on));
                    }}
                  >
                    {SCREEN_STATUS_FILTER_LABELS[value]}
                    {above.statusCounts !== null && (
                      <>
                        {/* Keeps the label and the count apart in the name: "Needs attention, 5". */}
                        <span className="tx-visually-hidden">, </span>
                        <span className="tx-screens-chip__count">{above.statusCounts[value]}</span>
                      </>
                    )}
                  </Chip>
                </span>
              ))}
            </div>
          </div>
          {!phone && addScreen !== null && <div className="tx-filter-row__end">{addScreen}</div>}
        </div>

        {/* Row 2: the tag chips, with the view controls at the end. */}
        <div className="tx-toolbar">
          <TagFilter
            tags={filterTags}
            selected={tagFilter}
            onChange={(next) => {
              setTagFilter(next);
              setPage(1);
            }}
            testId="screens-tag-filter"
            className="tx-screens-tags"
          />
          <div className="tx-toolbar__end">
            <Segmented
              label="View"
              iconOnly
              value={view}
              onChange={setView}
              options={VIEW_OPTIONS}
            />
            <IconButton
              icon={RefreshCw}
              label="Refresh"
              onClick={refreshAll}
              data-testid="screens-refresh"
            />
          </div>
        </div>

        {view === 'list' ? (
          <DataTable
            caption="Screens"
            columns={columns}
            rows={shownRows}
            rowId={rowId}
            sort={sort}
            onSortChange={(next) => {
              setSort(next);
              setPage(1);
            }}
            selection={
              canSelect
                ? {
                    selected,
                    onChange: setSelected,
                    rowLabel: (row) => row.display.name,
                    // A row kept in place under an open menu may no longer match.
                    isSelectable: (row) => matchedIds.has(rowId(row)),
                  }
                : undefined
            }
            rowActions={hasRowMenu ? menuFor : undefined}
            loading={tableLoading}
            empty={empty}
            footer={list.matched.length > 0 ? pagination : undefined}
            rowTestId={(row) => `screens-row-${row.display.id}`}
          />
        ) : tableLoading ? (
          <SkeletonGroup label="Loading screens">
            <TileGrid label="Screens" minTileWidth={240} className="tx-screens-grid">
              {Array.from({ length: 8 }, (_, index) => (
                <TileSkeleton key={index} />
              ))}
            </TileGrid>
          </SkeletonGroup>
        ) : shownRows.length === 0 ? (
          <div className="tx-card tx-card--flush">{empty}</div>
        ) : (
          <>
            <TileGrid label="Screens" minTileWidth={240} className="tx-screens-grid">
              {shownRows.map((row) => (
                <Tile
                  key={row.display.id}
                  name={row.display.name}
                  to={`/screens/${row.display.id}`}
                  testId={`screens-tile-${row.display.id}`}
                  media={<ScreenFrame display={row.display} />}
                  meta={
                    <span className="tx-screens-tile-meta">
                      <span className="tx-num">{canvasLabel(row.display)}</span>
                      {statusCell(row)}
                      {contentCell(row)}
                    </span>
                  }
                  actions={hasRowMenu ? menuFor(row) : undefined}
                  selection={
                    canSelect && matchedIds.has(row.display.id)
                      ? {
                          selected: selected.has(row.display.id),
                          label: row.display.name,
                          onChange: () => {
                            setSelected(toggleOne(selected, row.display.id));
                          },
                        }
                      : undefined
                  }
                />
              ))}
            </TileGrid>
            {pagination}
          </>
        )}

        <p className="tx-small tx-muted tx-screens-note">
          Status is what the player of each screen last reported, with the time of that report. It
          is not proof of what the screen shows. A screen that is in sync plays what was last pushed
          to it; changes waiting are not on it yet.
        </p>

        {canSelect && (
          <SelectionBar
            count={selected.size}
            label="Selected screens"
            onClear={() => {
              setSelected(new Set());
            }}
          >
            {canAssign && (
              <Button
                variant="ghost"
                size="sm"
                icon={ListVideo}
                data-testid="screens-bulk-assign"
                onClick={() => {
                  openAssign(selectedDisplays());
                }}
              >
                Assign content
              </Button>
            )}
            {canDetails && (
              <Button
                variant="ghost"
                size="sm"
                icon={Tags}
                data-testid="screens-bulk-tags"
                onClick={() => {
                  openTags(selectedDisplays());
                }}
              >
                Add tags
              </Button>
            )}
            {canPush && (
              <Button
                variant="ghost"
                size="sm"
                icon={Send}
                data-testid="screens-bulk-push"
                onClick={() => {
                  pushTo(selectedDisplays());
                }}
              >
                Push
              </Button>
            )}
            {canDelete && (
              <Button
                variant="danger"
                size="sm"
                icon={Trash}
                data-testid="screens-bulk-delete"
                onClick={() => {
                  setBulkDeleteTargets(selectedRows(list.matched, selected, rowId).map(toDelete));
                }}
              >
                Delete
              </Button>
            )}
          </SelectionBar>
        )}

        <PlaylistPickerDialog
          open={assign.open}
          onClose={() => {
            setAssign((state) => ({ ...state, open: false }));
          }}
          title={
            canPush
              ? whatToShowTitle(assignTargets)
              : assignSingle !== null || assignTargets.length === 0
                ? 'Assign content'
                : `Assign content to ${screensLabel(assignTargets.length)}`
          }
          description={`${
            assignSingle !== null
              ? // The title has the name when it asks what the screen should show.
                `${canPush ? '' : `Choose the playlist for ${assignSingle.name}. `}Nothing changes on the screen until you push.`
              : 'Every chosen screen gets this playlist. Nothing changes on a screen until you push.'
          }${replacedNote}`}
          confirmLabel={
            assignSingle !== null || assignTargets.length === 0
              ? 'Assign playlist'
              : `Assign to ${screensLabel(assignTargets.length)}`
          }
          push={
            canPush
              ? {
                  label:
                    assignSingle !== null
                      ? 'Push to this screen'
                      : pushButtonLabel(assignTargets.length, false),
                  description: `${whatToShowNote('playlist', assignTargets.length)}${replacedNote}`,
                  onConfirm: (playlist) => {
                    confirmAssign(playlist, true);
                  },
                }
              : undefined
          }
          currentId={assignCurrentId}
          // shortcut: content cannot be removed from a screen with a schedule or a layout in the list; send all three ids null and say "Content removed" if operators ask.
          allowNone={assignSingle !== null && !anyHasOtherContent([assignSingle], 'playlist')}
          noneHint="The screen keeps what it was last given."
          disabledReason={(playlist) =>
            // One that every screen has can still be pushed.
            (canPush && playlist.itemCount > 0) ||
            screensToAssign(assignTargets, playlist.id, unread).length > 0
              ? null
              : assignSingle !== null
                ? 'Assigned to this screen now'
                : 'Every chosen screen has this playlist'
          }
          drafts={[assignment]}
          failure={assignment.draft.dialogFailure}
          failureWords={ASSIGN_WORDS}
          onConfirm={(playlist) => {
            confirmAssign(playlist, false);
          }}
          testId="screens-assign"
        />

        <TagsDialog
          open={tagsDialog.open}
          onClose={() => {
            setTagsDialog((state) => ({ ...state, open: false }));
          }}
          items={tagsDialog.targets}
          tags={tags}
          allowCreate={canSetup}
          onSaved={reloadDisplays}
          testId="screens-tags"
        />

        <RevokePlayerDialog
          open={revoke.open}
          screenName={revoke.target?.name ?? null}
          busy={revoke.busy}
          onConfirm={confirmRevoke}
          onCancel={() => {
            setRevoke((state) => ({ ...state, open: false }));
          }}
        />
      </div>
      {deleteDialog}
      {bulkDeleteDialog}
    </Page>
  );
}

/** "Revoke this player?" from a row of the list: the screen's player loses its credential. */
export function RevokePlayerDialog({
  open,
  screenName,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  /** The screen whose player is revoked; null when it is not known. */
  readonly screenName: string | null;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const again = pairAgainLimit(useSession().licence, 1);
  return (
    <ConfirmDialog
      open={open}
      returnFocus="opener"
      title="Revoke this player?"
      confirmLabel="Revoke player"
      tone="danger"
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        The player paired with “{screenName ?? 'this screen'}” will lose access immediately. To use
        it again it must be paired with a new code.{again !== null && ` ${again}`}
      </p>
    </ConfirmDialog>
  );
}

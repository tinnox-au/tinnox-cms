import type {
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingPublishConfirms,
  WayfindingPublishRequest,
  WayfindingVersionDto,
} from '@tinnox/contracts';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { countLabel } from '../../lib/listView.ts';
import {
  findingsFromApi,
  hiddenLines,
  emergencyMark,
  emergencyPlacesLost,
  placeLabel,
  lostPlaceLabeller,
  placeNames,
  placesByLevel,
  previewLine,
  PUBLISH_CONFIRMATION_SENTENCE,
  publicChange,
  reachLine,
  roomsLeftPublic,
  type CheckedHere,
  type PublicChange,
} from '../../lib/wayfinding.ts';
import {
  closureMapOf,
  closuresAtPublish,
  opensAtPublish,
  standingEffect,
} from '../../lib/wayfindingClosures.ts';
import { publishAsks } from '../../lib/wayfindingConfirms.ts';
import { PLACE_KIND_LABELS } from '../../lib/wayfindingPlaces.ts';
import { waysChange, type WaysChange } from '../../lib/wayfindingWays.ts';
import { isStale, type WriteErrorWords } from '../../lib/writeFailure.ts';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  ErrorNotice,
  Fact,
  Facts,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { RefreshCw } from '../../ui/icons.ts';
import { MapFindings } from './MapFindings.tsx';
import { PublishClosures } from './PublishClosures.tsx';
import { PublishConfirms } from './PublishConfirms.tsx';
import { PublishEffects } from './PublishEffects.tsx';
import { RoomsNotice } from './RoomsNotice.tsx';
import { useAppsAtOpening } from './useAppsAtOpening.ts';
import { useReadAtOpening } from './useReadAtOpening.ts';
import { useCheckedVersion } from './useCheckedVersion.ts';
import './wayfinding.css';

/** The version to publish, and its check when this tab made it already (else it is read). */
export interface PublishTarget {
  readonly version: WayfindingVersionDto;
  readonly checked: CheckedHere | null;
}

export interface PublishMapDialogProps {
  readonly map: WayfindingMapDto;
  /** When the version the map shows as published was published, as the page last read both. */
  readonly nowPublishedAt: string | null;
  /**
   * The version visitors see, or saw last while the map is withdrawn, and which publish of it:
   * what the ways free of steps and the emergency places are compared with. Null: none ever was.
   */
  readonly lastSeen: WayfindingPublishConfirms['compared'];
  /** When that version was imported: a draft older than it lacks what was changed since. */
  readonly nowImportedAt?: string | null;
  /** The version to publish, a draft or an earlier one; null keeps the dialog closed. */
  readonly target: PublishTarget | null;
  /** The map's links, to name those a refused publish lists by their label. */
  readonly links: readonly WayfindingLinkDto[];
  /** The zone the closures' times are shown in, as on the map's page. */
  readonly zone: string;
  readonly onClose: () => void;
  /** The version is published: by the answer, or found so after an answer that was lost. */
  readonly onPublished: (map: WayfindingMapDto) => void;
  /**
   * Another publish or a withdrawal came first (409 `stale`): the dialog closes, and the page
   * reads the map again and says what changed.
   */
  readonly onStale: () => void;
  /** Reads the map again, after a publish whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

interface ConfirmDraft {
  readonly confirmed: boolean;
  /** Somebody walked the changed ways: asked, never sent (DEC-63). */
  readonly walked: boolean;
  /** The closures the member accepts opening again, whole or in part, by id (step 5.2). */
  readonly reopens: readonly string[];
  /** What of the version the member confirmed by name (`publishAsks`), by its key. */
  readonly named: readonly string[];
  /** The reading of what visitors see now that the member confirmed on: no other one is. */
  readonly against: string;
  /** The reading of the closures both ticks were given on, by its count: no other one is. */
  readonly closuresRead: number;
}

const NO_CHANGE: PublicChange = {
  places: [],
  renamed: [],
  otherDoors: false,
  reused: [],
  moved: [],
  areas: [],
  renamedAreas: [],
  goneAreas: [],
  redrawnAreas: [],
  emptyLevels: [],
  paths: 0,
  connectors: 0,
  steppedPaths: 0,
  steppedConnectors: 0,
};

const NO_WAYS: WaysChange = { added: [], gone: [], changed: [] };
/** A map with nothing on it: against it every way is new. */
const NO_MAP = {
  levels: { type: 'FeatureCollection', features: [] },
  places: { type: 'FeatureCollection', features: [] },
  paths: { type: 'FeatureCollection', features: [] },
  connectors: { type: 'FeatureCollection', features: [] },
} as const;

const START: ConfirmDraft = {
  confirmed: false,
  walked: false,
  reopens: [],
  named: [],
  against: '',
  closuresRead: 0,
};
const startDraft = (): ConfirmDraft => START;
const changed = (draft: ConfirmDraft) =>
  draft.confirmed || draft.walked || draft.reopens.length + draft.named.length > 0;
/** A refusal for closures the member was not shown, or did not accept (`closure_unseen`, `closure_reopened`). */
const namesClosures = (error: unknown) =>
  isApiRequestError(error) &&
  error.details.some(({ path }) => path === 'closuresSeen' || path === 'reopensClosures');

/** A refusal for what the member did not confirm by name, or for a place nobody could walk to. */
const unconfirmedOf = (error: unknown) =>
  isApiRequestError(error)
    ? error.details.filter(({ path }) => path === 'emergency' || path.startsWith('confirms.'))
    : [];
/** The server asked about closures as they are now: another one, or one ended, changes what. */
const closuresMoved = (error: unknown) =>
  namesClosures(error) ||
  unconfirmedOf(error).length > 0 ||
  (isApiRequestError(error) && error.code === 'service_unavailable');

const PUBLISH_WORDS: WriteErrorWords = {
  refused: 'The map was not published',
  unconfirmed: 'The publish could not be confirmed',
  reread:
    'The map is read again: if this version now shows as published, it was. If it does not, publish it again.',
  // Shown only for the moment before the dialog closes: the page then says what changed.
  stale: {
    title: 'What visitors see changed after this page was loaded',
    detail: 'Another version was published or withdrawn meanwhile, so nothing was published.',
  },
};

/** What changes, line by line under `lead`; nothing where there is nothing to say. */
function ChangeList({
  items,
  lead,
  testId,
}: {
  readonly items: readonly ({ readonly label: string } & (
    { readonly key: string } | { readonly ref: string }
  ))[];
  readonly lead?: string;
  readonly testId: string;
}) {
  if (items.length === 0) return null;
  return (
    <>
      {lead !== undefined && <p>{lead}</p>}
      <ul data-testid={testId}>
        {items.map((item) => (
          <li key={'key' in item ? item.key : item.ref}>{item.label}</li>
        ))}
      </ul>
    </>
  );
}

/** The ids a `link_start_hidden` refusal names: "The link <id> starts at a place ...". */
const LINK_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Publishes a draft, or an earlier version again (step 5.3: the same checks and confirmation;
 * `again` tells the server which publish of it the member saw). `map.publish`: Admin and Owner,
 * decision W4; plan 6.2. It shows what visitors will see (the public part: its counts, every
 * public place by level, what is left out as hidden, and against what they see now the places that
 * are new or get another name, with the rooms that a hidden or renamed place leaves as they were:
 * T24), how many places reach each other, the checker's warnings and what the publish means for
 * the Wayfinding apps and links, and every closure with those it changes and what they cut off on
 * this version; then the member confirms by name what is newly free of steps and what happens to the
 * emergency places (DEC-63, PublishConfirms.tsx), and the sentence of W4, which is recorded with the publish as the code
 * `public_and_safe_1`. The publish names the version it replaces, as the page had it when the
 * dialog opened, so another publish or a withdrawal first answers 409 `stale` (D24). A publish never changes a screen by itself (DEC-33).
 */
export function PublishMapDialog({
  map,
  nowPublishedAt,
  lastSeen,
  nowImportedAt = null,
  target,
  links,
  zone,
  onClose,
  onPublished,
  onStale,
  onReread,
}: PublishMapDialogProps) {
  const toast = useToast();
  const formId = useId();
  const open = target !== null;
  const subject = useOpening(open);
  const [shown, setShown] = useState(target);
  if (target !== null && target !== shown) setShown(target);
  // Counted up to read the closures again within one opening.
  const [closuresRead, setClosuresRead] = useState(0);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, ConfirmDraft, WayfindingPublishRequest>) =>
      api.publishWayfindingMap(map.id, value),
    onSaved: (published) => {
      onClose();
      onPublished(published);
      toast.success(`${published.name} published`, {
        detail: 'Every link of the map opens this version from now on.',
      });
    },
    onFailed: (reason) => {
      // A closure was added or ended after the list was read: read again, the window asks what the
      // server asks.
      if (closuresMoved(reason)) setClosuresRead((n) => n + 1);
      // What visitors see changed since the page was loaded: the page loads it again and says
      // what changed, so the member decides on the map as it is now (D24).
      if (!isStale(reason)) return;
      onClose();
      onStale();
    },
    reread: onReread,
  });
  const version = shown?.version ?? null;
  // The publish of it the member sees on the page: another one since answers 409 `stale`.
  const seenAt = version?.publishedAt ?? null;
  // The preview is read from the stored document when this tab did not check it: the member
  // confirms only what they were shown (plan 6.2, T24).
  const loaded = useCheckedVersion(map.id, version?.id ?? null, shown?.checked ?? null, subject);
  const checked = loaded.status === 'ready' ? loaded.data : null;
  // What this publish replaces, as the page had it when the dialog opened: the comparison below is
  // with that version and the request names it. So when the page reads the map again and someone
  // else has published meanwhile, nothing here changes under the member, the server answers 409
  // `stale`, and the page says what changed (D24).
  const replaces = useAtOpening(subject, map.publishedVersionId);
  // What visitors see now, read once here, for the places this publish makes public (T24) and for
  // those it takes from them.
  const now = useCheckedVersion(map.id, version === null ? null : replaces, null, subject);
  // While the map is withdrawn visitors see none, so all of the above is new to them. What is
  // confirmed by name is still held against what they saw last, as the server holds it: so
  // withdrawing first is no way round a question.
  const lastAt = useAtOpening(subject, lastSeen);
  const last = useCheckedVersion(
    map.id,
    version === null || replaces !== null ? null : (lastAt?.versionId ?? null),
    null,
    subject,
  );
  const before = replaces === null ? last : now;
  // A comparison read again after a failure is another one: the member confirms it anew, and
  // accepts anew the closures that change, whose words come from the comparison.
  const [nowRead, setNowRead] = useState(0);
  const against = `${String(nowRead)} ${now.status} ${last.status}`;
  const draft = form.draft.against === against ? form.draft : START;
  const { reopens, named } = draft;
  // Closures read again, after a refusal or a reading that had failed, may say what was not there
  // when the member confirmed: both ticks are of what they were shown, so they are given anew.
  // What they accepted of single closures stays: a closure names the same ways as before.
  const asShown = draft.closuresRead === closuresRead;
  const [confirmed, walked] = [draft.confirmed && asShown, draft.walked && asShown];
  const compared = now.status !== 'loading';
  const known = now.status === 'ready' ? now.data : null;
  // What visitors see now could not be read: nothing can be called new, or said to stay.
  const unread = now.status === 'error';
  const { change, changedWays, rooms } = useMemo(() => {
    if (checked === null || !compared) {
      return { change: NO_CHANGE, changedWays: NO_WAYS, rooms: [] };
    }
    // One comparison, of the public part next with the one visitors see now: with nothing
    // published, or nothing read, that is an empty one, so every public room and path is here.
    const [next, seen] = [checked.preview, known?.preview ?? null];
    const change = publicChange(next, seen);
    const comes = new Set(change.areas.map(({ ref }) => ref));
    return {
      change,
      changedWays: waysChange(next.part, seen?.part ?? NO_MAP),
      // Every one, not only what this publish adds: a room is easily taken for hidden.
      rooms: roomsLeftPublic(
        next.map,
        seen === null ? new Map() : placeNames(seen.map),
        undefined,
        (ref) => (unread ? 'is' : comes.has(ref) ? 'comes' : 'stays'),
      ),
    };
  }, [checked, compared, known, unread]);
  // With nothing to compare with, the places are the list below, not said twice.
  const added = known === null ? [] : change.places;
  const { renamed, renamedAreas, goneAreas, redrawnAreas, areas, reused, moved, emptyLevels } =
    change;
  const waysOf = (paths: number, connectors: number) =>
    [
      ...(paths === 0 ? [] : [countLabel(paths, 'path', 'paths')]),
      ...(connectors === 0 ? [] : [countLabel(connectors, 'connector', 'connectors')]),
    ].join(' and ');
  const ways = waysOf(change.paths, change.connectors);
  const stepped = waysOf(change.steppedPaths, change.steppedConnectors);
  const restCount = areas.length + emptyLevels.length + change.paths + change.connectors;
  // Another way, or a door that is new or elsewhere: somebody has to walk it. Not one that only
  // gets another name. Not known counts as changed.
  const { added: newWays, gone: goneWays, changed: otherWays } = changedWays;
  const asksWalked =
    known === null ||
    change.otherDoors ||
    otherWays.some(({ onSite }) => onSite) ||
    [newWays, goneWays, change.places, moved].some((list) => list.length > 0);
  // What visitors see now and get otherwise: other words, another use, another position, a step.
  const alteredCount =
    goneAreas.length +
    redrawnAreas.length +
    goneWays.length +
    otherWays.length +
    renamed.length +
    renamedAreas.length +
    reused.length +
    moved.length +
    change.steppedPaths +
    change.steppedConnectors;
  const emergencyLost =
    checked === null || known === null
      ? []
      : emergencyPlacesLost(checked.preview.places, known.preview.places);
  const emergencyLabel = lostPlaceLabeller(
    checked?.preview.places ?? [],
    known?.preview.places ?? [],
  );
  const saidRooms = new Set(rooms.map(({ roomRef }) => roomRef));

  // What the publish means for the Wayfinding apps is said before the confirmation, or that it
  // is not known: no confirmation while they are being read.
  const apps = useAppsAtOpening(open, subject);

  // Every closure is shown, and those this version may open again are accepted one by one before
  // the confirmation (step 5.2, T29). Not read, that is said, and the server refuses for each.
  const mapId = map.id;
  const readClosures = useCallback(
    (signal: AbortSignal) => api.listWayfindingClosures(mapId, signal),
    [mapId],
  );
  const closures = useReadAtOpening(open, `${subject}:${String(closuresRead)}`, readClosures);
  // The "Reading…" lines are plain text, and what replaces them is too long to be read out: a
  // screen reader says one short line once the window has read everything it shows.
  const reads = [loaded.status, now.status, last.status, apps.status, closures.status];
  const readSaid = reads.includes('loading')
    ? ''
    : reads.includes('error')
      ? 'Not everything this window shows could be read.'
      : 'Everything this window shows has been read.';
  const closed = closures.status === 'ready' ? closures.data : null;
  // What each closure does on this version, and what all of them cut off on it: a closure was
  // judged on the map of its day, and this version may lack the way it left open.
  const { effects, next, standing } = useMemo(() => {
    const none = { effects: [], next: null, standing: 'nothing' as const };
    if (checked === null || !compared || closed === null) return none;
    if (closed.items.every(({ state }) => state === 'ended')) return none;
    const next = closureMapOf(checked.preview.map);
    return {
      effects: closuresAtPublish(
        closed.items,
        next,
        known === null ? null : closureMapOf(known.preview.map),
      ),
      next,
      standing: standingEffect(next, closed.items, closed.startRefs),
    };
  }, [checked, compared, closed, known]);
  const accepted = new Set(reopens);
  // Worked out once everything it needs is read. A comparison or closures that could not be read
  // leave it without them: the server then names what is missing.
  const beforeRead = before.status !== 'loading';
  const beforePreview = before.status === 'ready' ? (before.data?.preview ?? null) : null;
  const closuresKnown = closures.status !== 'loading';
  const asks = useMemo(
    () =>
      checked === null || !beforeRead || !closuresKnown
        ? null
        : publishAsks(
            checked.preview,
            beforePreview,
            closed?.items ?? [],
            zone,
            before.status === 'error'
              ? 'unread'
              : replaces === null && lastAt !== null
                ? 'last'
                : 'now',
          ),
    [
      checked,
      beforeRead,
      before.status,
      beforePreview,
      replaces,
      lastAt,
      closuresKnown,
      closed,
      zone,
    ],
  );
  const isNamed = new Set(named);
  const askedWays = new Set(
    [...(asks?.connectors ?? []), ...(asks?.levels.flatMap(({ walks }) => walks) ?? [])].map(
      ({ key }) => key,
    ),
  );
  const otherNewWays = newWays.filter(({ key }) => !askedWays.has(key));

  // What went wrong is said at the top of a long form, and the button is at its end. Again once
  // the closures are read again after a refusal: the list under it changes its height.
  const problem = useRef<HTMLDivElement>(null);
  const closuresStatus = closures.status;
  useEffect(() => {
    if (form.failure !== null) problem.current?.scrollIntoView({ block: 'nearest' });
  }, [form.failure, closuresStatus]);
  const reopenIds = effects.filter(opensAtPublish).map(({ closure }) => closure.id);

  // No tick helps: the notice above says why.
  const never = asks !== null && (asks.noWay.length > 0 || asks.tooMany);
  const read =
    asks !== null && compared && apps.status !== 'loading' && closures.status !== 'loading';
  const ready =
    read &&
    !never &&
    asks.ticks.every((key) => isNamed.has(key)) &&
    reopenIds.every((id) => accepted.has(id)) &&
    (!asksWalked || walked);

  // The boxes still empty, for the button at the end of a long form: it says why it waits.
  const boxes = !read
    ? []
    : [
        ...asks.ticks.map((key) => isNamed.has(key)),
        ...reopenIds.map((id) => accepted.has(id)),
        ...(asksWalked ? [walked] : []),
        confirmed,
      ];
  const empty = boxes.filter((ticked) => !ticked).length;
  const waits =
    read && never
      ? 'This version cannot be published'
      : empty > 0
        ? `${String(empty)} of ${countLabel(boxes.length, 'box', 'boxes')} not ticked`
        : null;

  // The answer of the publish was lost and the page has read the map again (SCR-11). When that
  // shows this version as what visitors see, published at another time than the member saw, the
  // publish is done: a second one would be refused as `already_published`. The words claim no more
  // than was read: it may have been a colleague's publish of the same version.
  const lostAnswer = form.failure?.kind === 'unconfirmed';
  const tookEffect =
    lostAnswer &&
    version !== null &&
    map.publishedVersionId === version.id &&
    nowPublishedAt !== seenAt;
  const closedAt = useRef<string | null>(null);
  useEffect(() => {
    // Once for an opening: the page's callbacks change with every render.
    if (!tookEffect || closedAt.current === subject) return;
    closedAt.current = subject;
    onClose();
    // As after an answer that came: what the page said of the map before is no longer so.
    onPublished(map);
    toast.success(`${map.name}: this version is published`, {
      detail: 'The answer was lost, so the map was read again: visitors see this version now.',
    });
  }, [tookEffect, subject, onClose, onPublished, toast, map]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || version === null || !ready || !confirmed) return;
    form.submit({
      versionId: version.id,
      replacesVersionId: replaces,
      confirmation: 'public_and_safe_1',
      ...(seenAt === null ? {} : { again: { publishedAt: seenAt } }),
      ...(effects.length === 0
        ? {}
        : { closuresSeen: effects.map(({ closure }) => closure.id), reopensClosures: reopenIds }),
      confirms: { compared: lastAt, ...asks.refs },
    });
  };

  /** A refusal of the server worth more than its message: its findings, or the links it names. */
  const refusal = (error: unknown) => {
    if (!isApiRequestError(error) || !error.fromApi || error.details.length === 0) return null;
    const stranded = error.details.filter((detail) => detail.path === 'links');
    if (stranded.length > 0) {
      const labels = stranded.map((detail) => {
        const id = LINK_ID.exec(detail.message)?.[0]?.toLowerCase();
        return links.find((link) => link.id === id)?.label ?? 'A link not on this page';
      });
      return (
        <Banner
          tone="danger"
          live="assertive"
          title="Some links start at a place this version hides"
        >
          <p>
            Visitors would not see the starting place of these links on this version. Revoke them,
            or publish a version that shows their places.{' '}
            <span className="tx-code">{error.code}</span>
          </p>
          <ul data-testid="wayfinding-publish-stranded">
            {labels.map((label, index) => (
              <li key={`${String(index)}:${label}`}>{label}</li>
            ))}
          </ul>
        </Banner>
      );
    }
    if (namesClosures(error)) {
      return (
        <Banner
          tone="danger"
          live="assertive"
          title="The closures of this map have to be looked at again"
        >
          <p>
            Nothing was published: this map has a closure that was not shown here, or not as it is
            now. The closures are read again. Look at them below and confirm again, then publish or
            go back. <span className="tx-code">{error.code}</span>
          </p>
        </Banner>
      );
    }
    const unnamed = unconfirmedOf(error);
    return (
      <Banner tone="danger" live="assertive" title={PUBLISH_WORDS.refused}>
        <p>
          {error.message} <span className="tx-code">{error.code}</span>
        </p>
        {unnamed.length > 0 ? (
          <ul data-testid="wayfinding-publish-unconfirmed">
            {unnamed.map(({ message }, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        ) : (
          <MapFindings
            findings={findingsFromApi(error.details)}
            label="Faults the server found"
            tone="fault"
            testId="wayfinding-publish-faults"
          />
        )}
      </Banner>
    );
  };

  const hidden = checked === null ? [] : hiddenLines(checked.preview);
  // A large map has thousands of places: grouped once per preview, not on every tick of the box.
  const levels = useMemo(
    () => (checked === null ? [] : placesByLevel(checked.preview.places)),
    [checked],
  );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={
        seenAt !== null ? `Publish an earlier version of ${map.name}?` : `Publish ${map.name}?`
      }
      description="Check what visitors will see, and what else changes."
      drafts={[form]}
      testId="wayfinding-publish-dialog"
      footerStart={
        waits === null ? undefined : (
          <span id={`${formId}-empty`} data-testid="wayfinding-publish-empty">
            {waits}
          </span>
        )
      }
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={form.pending}
            aria-disabled={!confirmed || !ready || undefined}
            aria-describedby={waits === null ? undefined : `${formId}-empty`}
            data-testid="wayfinding-publish-submit"
          >
            Publish map
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        {/* There, empty, from the start: what comes into it is what a screen reader says. */}
        <p role="status" className="tx-visually-hidden" data-testid="wayfinding-publish-read">
          {readSaid}
        </p>
        <div ref={problem}>
          <WriteErrorNotice failure={form.failure} {...PUBLISH_WORDS} renderRefusal={refusal} />
        </div>
        <section className="tx-wf-preview" aria-labelledby={`${formId}-preview`}>
          {/* The dialog opens here, not at the confirmation under the list: focus on the first
              control would scroll a long list of places out of view before it was read. */}
          <h3
            id={`${formId}-preview`}
            className="tx-wf-preview__title"
            tabIndex={-1}
            data-autofocus
          >
            What visitors will see
          </h3>
          <Facts>
            <Fact label="Title at the top">{map.publicTitle}</Fact>
            {version !== null && (
              <Fact label="Version">imported {formatTimestamp(version.importedAt)}</Fact>
            )}
            {checked !== null && (
              <Fact label="Shown" testId="wayfinding-publish-shown">
                {previewLine(checked.preview)}
              </Fact>
            )}
            {checked !== null && (
              <Fact label="Left out as hidden" testId="wayfinding-publish-hidden">
                {hidden.length === 0 ? 'Nothing: every feature is public' : hidden.join('; ')}
              </Fact>
            )}
          </Facts>
          {version !== null &&
            seenAt === null &&
            nowImportedAt !== null &&
            version.importedAt < nowImportedAt && (
              <Banner tone="warn" title="This draft is older than the version visitors see now">
                <p>
                  What was changed in the map after this draft is not in it. Publishing the draft
                  takes that away again.
                </p>
              </Banner>
            )}
          {emergencyLost.length > 0 && (
            <Banner
              tone="warn"
              title={
                emergencyLost.length === 1
                  ? 'An emergency place that visitors see now goes or gets another use'
                  : `${String(emergencyLost.length)} emergency places that visitors see now go or get another use`
              }
            >
              <p>
                People look for {emergencyLost.length === 1 ? 'it' : 'them'} in an emergency.
                Publish only if this is right.
              </p>
              <ul data-testid="wayfinding-publish-emergency-lost">
                {emergencyLost.map(({ place, now: use }) => (
                  <li key={place.ref}>
                    {emergencyLabel(place)}
                    {emergencyMark(place.kind)}: visitors will{' '}
                    {use === null ? 'not see it' : `see it as ${PLACE_KIND_LABELS[use]}`}
                  </li>
                ))}
              </ul>
            </Banner>
          )}
          {checked !== null && compared && (
            <Banner
              tone={
                known !== null && added.length + alteredCount + restCount === 0 ? 'info' : 'warn'
              }
              title={
                now.status === 'error'
                  ? 'What visitors see now could not be read'
                  : now.data === null
                    ? 'Every place below becomes public'
                    : added.length === 0
                      ? restCount === 0
                        ? 'No place becomes public that visitors do not see now'
                        : 'No place becomes public, but other parts of the map do'
                      : `${String(added.length)} ${added.length === 1 ? 'place becomes' : 'places become'} public that visitors do not see now`
              }
              actions={
                now.status === 'error' ? (
                  <Button
                    size="sm"
                    icon={RefreshCw}
                    onClick={() => {
                      setNowRead((n) => n + 1);
                      now.retry();
                    }}
                  >
                    Try again
                  </Button>
                ) : undefined
              }
            >
              {now.status === 'error' && (
                <p>
                  So this cannot say which places, rooms and paths are new, nor which rooms keep the
                  old name of a place that gets another. Check every place below, and the rooms
                  here.
                </p>
              )}
              {now.status === 'ready' && now.data === null && (
                <p>Nothing of this map is published now.</p>
              )}
              {added.length > 0 && (
                <ul data-testid="wayfinding-publish-added">
                  {added.map((place) => (
                    <li key={place.ref}>
                      {placeLabel(place)}
                      {emergencyMark(place.kind)}
                    </li>
                  ))}
                </ul>
              )}
              {areas.length > 0 && (
                <>
                  <p>
                    {unread
                      ? `Visitors will see ${countLabel(areas.length, 'room or other area', 'rooms or other areas')}:`
                      : `${countLabel(areas.length, 'room or other area becomes', 'rooms or other areas become')} public that visitors do not see now:`}
                  </p>
                  <ul data-testid="wayfinding-publish-added-areas">
                    {areas.map(({ ref, label }) => (
                      <li key={ref}>{label}</li>
                    ))}
                  </ul>
                </>
              )}
              {emptyLevels.length > 0 && (
                <>
                  <p>
                    {unread
                      ? `Visitors will see ${countLabel(emptyLevels.length, 'level with no place or room on it', 'levels with no place or room on them')}:`
                      : `${countLabel(emptyLevels.length, 'level becomes public with no place or room on it', 'levels become public with no place or room on them')}:`}
                  </p>
                  <ul data-testid="wayfinding-publish-empty-levels">
                    {emptyLevels.map(({ ref, label }) => (
                      <li key={ref}>{label}</li>
                    ))}
                  </ul>
                </>
              )}
              {ways !== '' && (
                <p data-testid="wayfinding-publish-added-ways">
                  {unread
                    ? `Visitors will see ${ways}.`
                    : `${ways} ${change.paths + change.connectors === 1 ? 'becomes' : 'become'} public that visitors do not see now.`}
                </p>
              )}
              <ChangeList
                items={otherNewWays}
                lead={
                  otherNewWays.length < newWays.length
                    ? 'Those free of steps are below, to be confirmed. The others:'
                    : undefined
                }
                testId="wayfinding-publish-new-ways"
              />
              <ChangeList
                items={goneWays}
                lead="Visitors can no longer go:"
                testId="wayfinding-publish-gone-ways"
              />
              <ChangeList
                items={otherWays}
                lead="Ways that visitors use now and that change:"
                testId="wayfinding-publish-changed-ways"
              />
              <ChangeList
                items={goneAreas}
                lead="Rooms or other areas that visitors no longer see:"
                testId="wayfinding-publish-gone-areas"
              />
              <ChangeList
                items={redrawnAreas}
                lead="Rooms or other areas that get another outline, use or category:"
                testId="wayfinding-publish-redrawn-areas"
              />
              {renamed.length > 0 && (
                <>
                  <p>
                    {renamed.length === 1
                      ? '1 place that visitors see now gets another name, code or level:'
                      : `${String(renamed.length)} places that visitors see now get another name, code or level:`}
                  </p>
                  <ul data-testid="wayfinding-publish-relabelled">
                    {renamed.map(({ ref, from, to }) => (
                      <li key={ref}>
                        {from} → {to}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {reused.length > 0 && (
                <>
                  <p>
                    {countLabel(
                      reused.length,
                      'place that visitors see now gets',
                      'places that visitors see now get',
                    )}{' '}
                    another use:
                  </p>
                  <ul data-testid="wayfinding-publish-reused">
                    {reused.map(({ ref, label, from, to }) => (
                      <li key={ref}>
                        {label}: {PLACE_KIND_LABELS[from]} → {PLACE_KIND_LABELS[to]}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {moved.length > 0 && (
                <>
                  <p>
                    {countLabel(
                      moved.length,
                      'place that visitors see now moves',
                      'places that visitors see now move',
                    )}{' '}
                    by a metre or more:
                  </p>
                  <ul data-testid="wayfinding-publish-moved">
                    {moved.map(({ ref, label }) => (
                      <li key={ref}>{label}</li>
                    ))}
                  </ul>
                </>
              )}
              {stepped !== '' && (
                <p data-testid="wayfinding-publish-stepped">
                  {stepped} that visitors use now{' '}
                  {change.steppedPaths + change.steppedConnectors === 1 ? 'is' : 'are'} no longer
                  step-free.
                </p>
              )}
              {renamedAreas.length > 0 && (
                <>
                  <p>
                    {countLabel(
                      renamedAreas.length,
                      'room or other area that visitors see now gets',
                      'rooms or other areas that visitors see now get',
                    )}{' '}
                    another name or level:
                  </p>
                  <ul data-testid="wayfinding-publish-relabelled-areas">
                    {renamedAreas.map(({ ref, from, to }) => (
                      <li key={ref}>
                        {from} → {to}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Banner>
          )}
          <RoomsNotice rooms={rooms} every testId="wayfinding-publish-rooms" />
          {checked !== null && checked.preview.reach.length > 0 && (
            <ul className="tx-wf-preview__reach" data-testid="wayfinding-publish-reach">
              {checked.preview.reach.map((reach) => (
                <li key={reach.profile}>{reachLine(reach)}</li>
              ))}
            </ul>
          )}
          {/* The public part itself: the member confirms the sentence of W4 on the places they
              were shown by name, not on a count (T24; review of phase 2). Names are the map's
              own text, shown as text. The whole list is in the dialog, which scrolls, as the
              warnings below are: the member passes every place on the way to the confirmation. */}
          {levels.length > 0 && (
            <div className="tx-wf-preview__places" data-testid="wayfinding-publish-places">
              {levels.map((level) => (
                <section key={level.ref}>
                  <h4 className="tx-wf-preview__level">
                    {level.name} ({String(level.places.length)})
                  </h4>
                  <ul>
                    {level.places.map((place) => (
                      <li key={place.ref}>
                        {place.name}
                        {place.code !== null && (
                          <>
                            {' '}
                            <span className="tx-code">{place.code}</span>
                          </>
                        )}
                        {emergencyMark(place.kind)}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          {loaded.status === 'loading' && (
            <p className="tx-muted">Reading what visitors will see…</p>
          )}
          {loaded.status === 'error' && (
            <ErrorNotice
              error={loaded.error}
              title="What visitors will see could not be read"
              onRetry={loaded.retry}
            />
          )}
        </section>
        {checked !== null && (
          <MapFindings
            findings={checked.warnings.filter(
              ({ code, feature }) =>
                code !== 'hidden_place_room_public' || !saidRooms.has(feature ?? ''),
            )}
            label="Warnings"
            tone="warning"
            testId="wayfinding-publish-warnings"
          />
        )}
        {checked !== null && (
          <PublishEffects
            mapId={map.id}
            places={checked.preview.places}
            now={now}
            links={links}
            apps={apps}
          />
        )}
        <PublishClosures
          closures={closures}
          onReadAgain={() => {
            setClosuresRead((n) => n + 1);
          }}
          effects={effects}
          compared={known !== null ? 'published' : unread ? 'unread' : 'none'}
          next={next}
          standing={standing}
          zone={zone}
          accepted={accepted}
          locked={form.locked}
          onToggle={(id) => {
            form.edit({
              ...draft,
              against,
              reopens: accepted.has(id) ? reopens.filter((item) => item !== id) : [...reopens, id],
            });
          }}
        />
        {last.status === 'error' && (
          <ErrorNotice
            error={last.error}
            title="What visitors saw last could not be read, so everything counts as new to them"
            onRetry={() => {
              setNowRead((n) => n + 1);
              last.retry();
            }}
          />
        )}
        {asks !== null && (
          <PublishConfirms
            asks={asks}
            named={isNamed}
            locked={form.locked}
            onToggle={(key) => {
              form.edit({
                ...draft,
                against,
                named: isNamed.has(key) ? named.filter((item) => item !== key) : [...named, key],
              });
            }}
          />
        )}
        {asksWalked && (
          <Checkbox
            checked={walked}
            disabled={form.locked || !read}
            label="Someone who knows this site has walked the ways this publish changes, up to each new or moved place."
            hint="Check that every door is open to visitors, that a step-free way has no steps, and the last few metres to each place. This answer is not recorded. If nobody has walked them, keep the draft."
            data-testid="wayfinding-publish-walked"
            onChange={(next) => {
              form.edit({ ...draft, confirmed, walked: next, against, closuresRead });
            }}
          />
        )}
        <Checkbox
          checked={confirmed}
          disabled={form.locked || !read}
          label={PUBLISH_CONFIRMATION_SENTENCE}
          hint="Your confirmation is recorded with the publish."
          data-testid="wayfinding-publish-confirm"
          onChange={(next) => {
            form.edit({ ...draft, confirmed: next, walked, against, closuresRead });
          }}
        />
      </form>
    </Dialog>
  );
}

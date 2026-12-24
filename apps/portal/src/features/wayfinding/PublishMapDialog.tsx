import type {
  WayfindingLinkDto,
  WayfindingMapDto,
  WayfindingPublishRequest,
  WayfindingVersionDto,
} from '@tinnox/contracts';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  findingsFromApi,
  hiddenLines,
  placeLabel,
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
import { PublishEffects } from './PublishEffects.tsx';
import { RoomsNotice } from './RoomsNotice.tsx';
import { useAppsAtOpening } from './useAppsAtOpening.ts';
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
  /** The version to publish, a draft or an earlier one; null keeps the dialog closed. */
  readonly target: PublishTarget | null;
  /** The map's links, to name those a refused publish lists by their label. */
  readonly links: readonly WayfindingLinkDto[];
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
  /** The reading of what visitors see now that the member confirmed on: no other one is. */
  readonly against: string;
}

const NO_CHANGE: PublicChange = {
  places: [],
  renamed: [],
  areas: [],
  renamedAreas: [],
  paths: 0,
  connectors: 0,
};

const START: ConfirmDraft = { confirmed: false, against: '' };
const startDraft = (): ConfirmDraft => START;
const changed = (draft: ConfirmDraft) => draft.confirmed;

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

/** The ids a `link_start_hidden` refusal names: "The link <id> starts at a place ...". */
const LINK_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Publishes a draft, or an earlier version again (step 5.3: the same checks and confirmation;
 * `again` tells the server which publish of it the member saw). `map.publish`: Admin and Owner,
 * decision W4; plan 6.2. It shows what visitors will see (the public part: its counts, every
 * public place by level, what is left out as hidden, and against what they see now the places that
 * are new or get another name, with the rooms that a hidden or renamed place leaves as they were:
 * T24), how many places reach each other, the checker's warnings and what the publish means for
 * the Wayfinding apps and links; then the member
 * confirms the sentence of W4, which is recorded with the publish as the code
 * `public_and_safe_1`. The publish names the version it replaces, as the page had it when the
 * dialog opened, so another publish or a withdrawal first answers 409 `stale` (D24). A publish never changes a screen by itself (DEC-33).
 */
export function PublishMapDialog({
  map,
  nowPublishedAt,
  target,
  links,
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
  // A comparison read again after a failure is another one: the member confirms it anew.
  const against = now.status;
  const confirmed = form.draft.confirmed && form.draft.against === against;
  const compared = now.status !== 'loading';
  const known = now.status === 'ready' ? now.data : null;
  // What visitors see now could not be read: nothing can be called new, or said to stay.
  const unread = now.status === 'error';
  const { change, rooms } = useMemo(() => {
    if (checked === null || !compared) return { change: NO_CHANGE, rooms: [] };
    // One comparison, of the public part next with the one visitors see now: with nothing
    // published, or nothing read, that is an empty one, so every public room and path is here.
    const [next, seen] = [checked.preview, known?.preview ?? null];
    const change = publicChange(next, seen);
    const comes = new Set(change.areas.map(({ ref }) => ref));
    return {
      change,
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
  const { renamed, renamedAreas, areas } = change;
  const count = (n: number, one: string, many: string) =>
    n === 1 ? `1 ${one}` : `${String(n)} ${many}`;
  const ways = [
    ...(change.paths === 0 ? [] : [count(change.paths, 'path', 'paths')]),
    ...(change.connectors === 0 ? [] : [count(change.connectors, 'connector', 'connectors')]),
  ].join(' and ');
  const restCount = areas.length + change.paths + change.connectors;
  const saidRooms = new Set(rooms.map(({ roomRef }) => roomRef));

  // What the publish means for the Wayfinding apps is said before the confirmation, or that it
  // is not known: no confirmation while they are being read.
  const apps = useAppsAtOpening(open, subject);
  const ready = checked !== null && compared && apps.status !== 'loading';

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
    return (
      <Banner tone="danger" live="assertive" title={PUBLISH_WORDS.refused}>
        <p>
          {error.message} <span className="tx-code">{error.code}</span>
        </p>
        <MapFindings
          findings={findingsFromApi(error.details)}
          label="Faults the server found"
          tone="fault"
          testId="wayfinding-publish-faults"
        />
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
            data-testid="wayfinding-publish-submit"
          >
            Publish map
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...PUBLISH_WORDS} renderRefusal={refusal} />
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
          {checked !== null && compared && (
            <Banner
              tone={
                known !== null &&
                added.length + renamed.length + renamedAreas.length + restCount === 0
                  ? 'info'
                  : 'warn'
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
                  <Button size="sm" icon={RefreshCw} onClick={now.retry}>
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
                    <li key={place.ref}>{placeLabel(place)}</li>
                  ))}
                </ul>
              )}
              {areas.length > 0 && (
                <>
                  <p>
                    {unread
                      ? `Visitors will see ${count(areas.length, 'room or other area', 'rooms or other areas')}:`
                      : `${count(areas.length, 'room or other area becomes', 'rooms or other areas become')} public that visitors do not see now:`}
                  </p>
                  <ul data-testid="wayfinding-publish-added-areas">
                    {areas.map(({ ref, label }) => (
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
              {renamedAreas.length > 0 && (
                <>
                  <p>
                    {count(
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
        <Checkbox
          checked={confirmed}
          disabled={form.locked || !ready}
          label={PUBLISH_CONFIRMATION_SENTENCE}
          hint="Your confirmation is recorded with the publish."
          data-testid="wayfinding-publish-confirm"
          onChange={(next) => {
            form.edit({ confirmed: next, against });
          }}
        />
      </form>
    </Dialog>
  );
}

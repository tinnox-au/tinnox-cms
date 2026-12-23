import {
  WAYFINDING_VERSIONS_PER_MAP_MAX,
  wayfindingRefKey,
  type WayfindingAppDto,
  type WayfindingCoordinate,
  type WayfindingLinkDto,
  type WayfindingMapDto,
  type WayfindingPlaceEdit,
  type WayfindingPlaceEditKind,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { applyWayfindingPlaceEdits, type CheckedWayfindingMap } from '@tinnox/domain';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useReread } from '../../hooks/useReread.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { findingsFromApi } from '../../lib/wayfinding.ts';
import {
  changeLines,
  checkDraft,
  editedRows,
  editKey,
  findPlaces,
  openVersion,
  pendingEdits,
  PLACE_KIND_LABELS,
  placeRows,
  replacedElsewhere,
  startingVersions,
  versionLabel,
  withEdit,
  type DraftCheck,
  type OpenedVersion,
  type PlaceRow,
} from '../../lib/wayfindingPlaces.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { useCanAtMount } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { RefreshCw, Undo2 } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Card,
  CardHeader,
  ErrorNotice,
  Field,
  SearchField,
  Select,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { MapFindings } from './MapFindings.tsx';
import { PlaceFields } from './PlaceFields.tsx';
import { PlacePicture } from './PlacePicture.tsx';
import './places.css';
import './wayfinding.css';

type Edits = readonly WayfindingPlaceEdit[];

const NO_EDITS: Edits = [];
const noEdits = (): Edits => NO_EDITS;
const changesMap = (edits: Edits, opened: OpenedVersion): boolean =>
  pendingEdits(placeRows(opened.check.checked.map), edits).length > 0;

/** Places the list shows at once: a map may have thousands, and a search finds the rest. */
const LISTED = 100;
/** Versions left at which the page says how many there are. */
const FEW_LEFT = 10;
/** The pause that ends typing: the whole map is checked then, not at each key. */
const CHECK_AFTER_MS = 300;

const SAVE_WORDS: WriteErrorWords = {
  refused: 'The changes were not saved',
  unconfirmed: 'The save could not be confirmed',
  reread:
    'The map is being read again. If your changes then no longer show as unsaved, they were saved as a new version. If they still do, save again.',
  stale: {
    title: 'Another version of this map was added after you opened it',
    detail:
      'Nothing was saved and your changes are still here. Put them on the newest version, check them, then save again.',
  },
};

export interface PlaceEditorProps {
  readonly map: WayfindingMapDto;
  readonly initial: OpenedVersion;
  /** Every version of the map as the page read them, newest first. */
  readonly versions: readonly WayfindingVersionDto[];
  readonly apps: readonly WayfindingAppDto[];
  readonly links: readonly WayfindingLinkDto[];
}

/** What a save sends: the edited map the checker passed, and the number of versions it was made on. */
interface Save {
  readonly checked: CheckedWayfindingMap;
  readonly versionsSeen: number;
}

/**
 * The place editor of a map (docs/wayfinding-plan.md, step 5.1 and section 14.43). A member finds
 * a place, changes it in the fields or moves it on the picture, sees every change with its undo
 * and what the checker says, and saves. The save is an import: the whole edited map becomes a new
 * draft, judged by the API like any document, and nothing is public until an Admin or Owner
 * publishes it. Until then the edits are held here alone.
 *
 * Two members at once: a save names how many versions the page saw. When another came since, it
 * is refused (409 `stale`) and the edits stay; they are by reference, so they can be put on the
 * newest version, where the list says which of them replace something the other member changed.
 * No other way takes the new number without showing what came: `open` sees to it.
 */
export function PlaceEditor({
  map,
  initial,
  versions: read,
  apps: readApps,
  links: readLinks,
}: PlaceEditorProps) {
  const toast = useToast();
  const navigate = useNavigate();
  const baseId = useId();
  const mapPage = `/apps/wayfinding/${encodeURIComponent(map.id)}`;
  const readOnly = !useCanAtMount('map.write');

  const [opened, setOpened] = useState(initial);
  /** The map's versions, newest first: as many as `opened.versionsSeen`, always. */
  const [versions, setVersions] = useState(read);
  /** What the edits may touch: read again with every version opened. */
  const [uses, setUses] = useState({ apps: readApps, links: readLinks });
  /** The version chosen was not opened: another member's newer one was, for them to see first. */
  const [anotherAdded, setAnotherAdded] = useState(false);
  /** The places of the version the edits were made on, once they were put on another. */
  const [madeOn, setMadeOn] = useState<readonly PlaceRow[] | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<unknown>(null);
  const [query, setQuery] = useState('');
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  /** Why the last move on the picture was not taken. */
  const [moveRefused, setMoveRefused] = useState<string | null>(null);

  const { map: document } = opened.check.checked;
  const rows = useMemo(() => placeRows(document), [document]);
  const levels = useMemo(
    () =>
      document.levels.features
        .map(({ properties }) => properties)
        .sort((a, b) => a.ordinal - b.ordinal),
    [document],
  );
  const [chosenLevel, setChosenLevel] = useState(rows[0]?.levelRef ?? '');
  // Another version may not have the level chosen on the one before.
  const levelRef = levels.some(({ ref }) => ref === chosenLevel)
    ? chosenLevel
    : (rows[0]?.levelRef ?? levels[0]?.ref ?? '');

  /** After a lost answer: when the newest version holds every change, the save went through. */
  const reread = useReread(
    useCallback(
      async (signal: AbortSignal) => {
        const list = await api.listWayfindingVersions(map.id, signal);
        const newest = list[0];
        if (newest === undefined || list.length === opened.versionsSeen) return null;
        const found = await api.getWayfindingVersionDocument(map.id, newest.id, signal);
        return { list, fresh: openVersion(newest, list.length, found) };
      },
      [map.id, opened.versionsSeen],
    ),
    (answer) => {
      if (answer === null || changesMap(form.draft, answer.fresh)) return;
      setVersions(answer.list);
      setOpened(answer.fresh);
    },
  );

  const form = useDraftSave({
    name: map.name,
    saved: opened,
    draftOf: noEdits,
    isDirty: changesMap,
    readOnly,
    save: ({ value }: Submitted<OpenedVersion, Edits, Save>) =>
      api.importWayfindingVersion(map.id, value.checked, value.versionsSeen),
    onSaved: () => {
      toast.success('Saved as a new draft', {
        detail: 'Visitors see it once an Admin or Owner publishes it.',
      });
      void navigate(mapPage);
    },
    reread,
  });
  const { draft: edits, dirty } = form;
  // Another version is on its way: an edit made now would be judged on the one before it.
  const locked = form.locked || opening;

  const shown = useMemo(() => editedRows(rows, edits), [rows, edits]);
  const pending = useMemo(() => pendingEdits(rows, edits), [rows, edits]);
  const lines = useMemo(() => changeLines(document, rows, pending), [document, rows, pending]);
  const [checked, setChecked] = useState<{
    readonly of: Edits;
    readonly on: OpenedVersion;
    readonly check: DraftCheck;
  } | null>(null);
  useEffect(() => {
    if (pending.length === 0) return undefined;
    const timer = window.setTimeout(() => {
      setChecked({ of: pending, on: opened, check: checkDraft(opened, pending, uses) });
    }, CHECK_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [opened, pending, uses]);
  // What the last check said stays while the next one waits, but never for another version, and
  // a save waits for the check of the very edits it sends.
  const check = pending.length > 0 && checked?.on === opened ? checked.check : null;
  const checkedNow = checked?.of === pending;
  const replaced = useMemo(
    () => (madeOn === null ? null : replacedElsewhere(madeOn, rows, pending)),
    [madeOn, rows, pending],
  );
  const changed = useMemo(
    () => new Set(pending.map((edit) => wayfindingRefKey(edit.ref))),
    [pending],
  );

  // By what a place is called now or was before the edits, so a renamed one stays in the list.
  const matches = new Set(
    [...findPlaces(shown, query), ...findPlaces(rows, query)].map(({ ref }) => ref),
  );
  const found = shown.filter(({ ref }) => matches.has(ref));
  const selected = shown.find((row) => row.ref === selectedRef) ?? null;
  const savedRow = rows.find((row) => row.ref === selectedRef) ?? null;
  const refusals = check?.ok === false ? check.refusals : [];
  const errors = new Map<WayfindingPlaceEditKind, string>();
  for (const { index, message } of refusals) {
    const edit = index === null ? undefined : checked?.of[index];
    if (
      edit !== undefined &&
      selected !== null &&
      wayfindingRefKey(edit.ref) === wayfindingRefKey(selected.ref)
    ) {
      errors.set(edit.edit, message);
    }
  }

  const { choices } = startingVersions(versions);
  const used = opened.versionsSeen;
  const full = used >= WAYFINDING_VERSIONS_PER_MAP_MAX;
  const savable = dirty && checkedNow && check?.ok === true && !full && !opening;

  const edit = (next: WayfindingPlaceEdit) => {
    setMoveRefused(null);
    if (!locked) form.edit(withEdit(rows, edits, next));
  };
  const undo = (keys: ReadonlySet<string>) => {
    setMoveRefused(null);
    if (locked) return;
    form.edit(edits.filter((other) => !keys.has(editKey(other))));
    // The button pressed goes with its change.
    draftRef.current?.focus();
  };
  const select = (ref: string) => {
    setMoveRefused(null);
    setSelectedRef(ref);
    const level = rows.find((row) => row.ref === ref)?.levelRef;
    if (level !== undefined) setChosenLevel(level);
  };

  /** A place let go on the picture: taken when the checker takes it, else put back, and why. */
  const move = (ref: string, to: WayfindingCoordinate) => {
    if (locked) return;
    const next: WayfindingPlaceEdit = { edit: 'position', ref, to };
    const wanted = pendingEdits(rows, withEdit(rows, edits, next));
    const result = applyWayfindingPlaceEdits(opened.check.checked, wanted);
    const refusal = result.ok
      ? undefined
      : result.refusals.find(({ index }) => index !== null && wanted[index] === next);
    if (refusal === undefined) edit(next);
    else setMoveRefused(`Not moved. ${refusal.message}`);
  };

  const draftRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLSelectElement>(null);
  const focusAfter = useRef<HTMLElement | null>(null);
  // Opening a version takes away or disables what was pressed, and the focus with it.
  useEffect(() => {
    if (opening) return;
    if (window.document.activeElement === window.document.body) focusAfter.current?.focus();
    focusAfter.current = null;
  }, [opening]);

  /**
   * Puts the edits on a version read now: the one named, or the newest. When another member added
   * one since the page last read them, the newest opens whatever was chosen, and the page says so:
   * the save's number of versions says "I have seen these", so it is taken only with theirs open.
   */
  const open = async (versionId: string | null) => {
    if (locked) return;
    focusAfter.current = versionId === null ? draftRef.current : startRef.current;
    setOpening(true);
    setOpenError(null);
    try {
      const [list, apps, links] = await Promise.all([
        api.listWayfindingVersions(map.id),
        api.listWayfindingApps(),
        api.listWayfindingLinks(map.id),
      ]);
      const [newest] = list;
      if (newest === undefined) throw new Error('This map has no version now.');
      const another = newest.id !== versions[0]?.id || list.length !== versions.length;
      const chosen = another ? undefined : list.find((one) => one.id === versionId);
      const version = chosen ?? newest;
      const found = await api.getWayfindingVersionDocument(map.id, version.id);
      const fresh = openVersion(version, list.length, found);
      setMadeOn((held) => (pending.length === 0 ? null : (held ?? rows)));
      setVersions(list);
      setUses({ apps, links });
      setOpened(fresh);
      setAnotherAdded(versionId !== null && version.id !== versionId);
      setMoveRefused(null);
      form.dismissFailure();
    } catch (error) {
      setOpenError(error);
    } finally {
      setOpening(false);
    }
  };

  const save = () => {
    if (!savable || form.locked) return;
    form.submit({ checked: check.checked, versionsSeen: opened.versionsSeen });
  };

  return (
    <EditorPage
      title={`Edit places of ${map.name}`}
      back={{ to: mapPage, label: map.name }}
      drafts={[form]}
      status={
        <span role="status" data-testid="places-save-state">
          {headerStatusLabel(dirty)}
        </span>
      }
      actions={
        <Button
          variant="primary"
          busy={form.pending}
          aria-disabled={!savable || undefined}
          onClick={save}
          data-testid="places-save"
        >
          Save as a new draft
        </Button>
      }
    >
      <div className="tx-places" data-testid="place-editor" aria-busy={locked || undefined}>
        <WriteErrorNotice
          failure={form.failure}
          {...SAVE_WORDS}
          renderRefusal={(error) =>
            !isApiRequestError(error) || !error.fromApi || error.details.length === 0 ? null : (
              <Banner tone="danger" live="assertive" title={SAVE_WORDS.refused}>
                <p>
                  {error.message} <span className="tx-code">{error.code}</span>
                </p>
                <MapFindings
                  findings={findingsFromApi(error.details)}
                  label="Faults the server found"
                  tone="fault"
                  testId="places-server-faults"
                />
              </Banner>
            )
          }
        />
        {form.failure?.kind === 'stale' && (
          <div>
            <Button
              icon={RefreshCw}
              busy={opening}
              onClick={() => {
                void open(null);
              }}
              data-testid="places-put-on-newest"
            >
              Put my changes on the newest version
            </Button>
          </div>
        )}
        {openError !== null && (
          <ErrorNotice error={openError} title="The version could not be opened" />
        )}
        {anotherAdded && (
          <Banner tone="warn" live="polite" title="Another version was added meanwhile">
            <p data-testid="places-another-added">
              It is open now, not the one you chose, so that you see what changed. Your own changes
              are kept. To start from another version all the same, choose it again.
            </p>
          </Banner>
        )}
        {full ? (
          <Banner tone="warn" title="This map can take no more versions">
            <p data-testid="places-full">
              It has {String(used)} versions, the most a map may have, and every save adds one. Ask
              TINNOX to remove old ones.
            </p>
          </Banner>
        ) : (
          WAYFINDING_VERSIONS_PER_MAP_MAX - used <= FEW_LEFT && (
            <Banner tone="info" title="Few versions are left">
              <p data-testid="places-few-left">
                Every save adds a version. This map has {String(used)} of the{' '}
                {String(WAYFINDING_VERSIONS_PER_MAP_MAX)} it may have, so make your changes
                together, then save once.
              </p>
            </Banner>
          )
        )}

        <div className="tx-editor">
          <div className="tx-places__column">
            <Card as="section" aria-labelledby={`${baseId}-find`}>
              <CardHeader id={`${baseId}-find`} title="Places" size="title" />
              <div className="tx-places-list">
                <Field
                  label="Start from"
                  hint={
                    choices.length > 1
                      ? 'A draft waits that visitors do not see yet. Choose which of the two you change.'
                      : 'Your changes become a new draft. This version stays as it is.'
                  }
                >
                  {(control) => (
                    <Select
                      {...control}
                      ref={startRef}
                      value={opened.version.id}
                      disabled={locked}
                      data-testid="places-start-from"
                      onChange={(event) => {
                        void open(event.target.value);
                      }}
                    >
                      {[
                        ...(choices.some(({ id }) => id === opened.version.id)
                          ? []
                          : [opened.version]),
                        ...choices,
                      ].map((version) => (
                        <option key={version.id} value={version.id}>
                          {versionLabel(version)}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <SearchField
                  label="Find a place"
                  placeholder="Name, code, level or kind…"
                  value={query}
                  onChange={setQuery}
                  data-testid="places-search"
                />
                <p className="tx-small tx-muted" role="status" data-testid="places-found">
                  {found.length > LISTED
                    ? `${String(found.length)} places. The first ${String(LISTED)} are listed: search to find the others.`
                    : found.length === 1
                      ? '1 place'
                      : `${String(found.length)} places`}
                </p>
                {found.length > 0 && (
                  <ul className="tx-places-list__rows" data-testid="places-list">
                    {found.slice(0, LISTED).map((row) => (
                      <li key={row.ref}>
                        <button
                          type="button"
                          className="tx-places-list__row"
                          aria-pressed={row.ref === selectedRef}
                          data-ref={row.ref}
                          onClick={() => {
                            select(row.ref);
                          }}
                        >
                          <span>{row.name.trim() === '' ? 'No name' : row.name}</span>
                          <span className="tx-places-list__meta">
                            {[
                              row.code,
                              PLACE_KIND_LABELS[row.kind],
                              row.level,
                              row.audience === 'hidden' ? 'Hidden' : null,
                              changed.has(wayfindingRefKey(row.ref)) ? 'Changed' : null,
                            ]
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          </div>

          <div className="tx-places__column">
            <Card as="section" aria-labelledby={`${baseId}-picture`}>
              <CardHeader id={`${baseId}-picture`} title="Picture" size="title" />
              <div className="tx-places__fields">
                {levels.length > 1 && (
                  <Field label="Level">
                    {(control) => (
                      <Select
                        {...control}
                        width="md"
                        value={levelRef}
                        data-testid="places-level"
                        onChange={(event) => {
                          setChosenLevel(event.target.value);
                        }}
                      >
                        {levels.map(({ ref, name, audience }) => (
                          <option key={ref} value={ref}>
                            {name}
                            {audience === 'hidden' ? ' (hidden)' : ''}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
                <PlacePicture
                  map={document}
                  levelRef={levelRef}
                  rows={shown}
                  selectedRef={selectedRef}
                  changed={changed}
                  locked={locked}
                  onSelect={select}
                  onMove={move}
                />
                <p role="status" className="tx-small" data-testid="places-move-refused">
                  {moveRefused}
                </p>
              </div>
            </Card>

            <Card as="section" aria-labelledby={`${baseId}-place`}>
              <CardHeader
                id={`${baseId}-place`}
                title={savedRow === null ? 'Place' : savedRow.name}
                size="title"
                description={
                  savedRow === null
                    ? undefined
                    : `${savedRow.level}. Links, screens and closures know it as ${savedRow.ref}, which never changes.`
                }
              />
              {selected === null || savedRow === null ? (
                <p className="tx-muted" data-testid="places-none-chosen">
                  Choose a place in the list or on the picture to change it.
                </p>
              ) : (
                <PlaceFields
                  key={`${opened.version.id}:${selected.ref}`}
                  map={document}
                  saved={savedRow}
                  row={selected}
                  locked={locked}
                  errors={errors}
                  onEdit={edit}
                />
              )}
            </Card>

            <Card as="section" aria-labelledby={`${baseId}-changes`}>
              <CardHeader
                id={`${baseId}-changes`}
                title="Changes"
                size="title"
                actions={
                  lines.length > 1 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-disabled={locked || undefined}
                      onClick={() => {
                        undo(new Set(edits.map(editKey)));
                      }}
                    >
                      Undo all
                    </Button>
                  ) : undefined
                }
              />
              <div
                ref={draftRef}
                role="group"
                aria-labelledby={`${baseId}-changes`}
                tabIndex={-1}
                data-testid="places-draft"
              >
                {lines.length === 0 ? (
                  <p className="tx-muted" data-testid="places-no-changes">
                    Nothing is changed yet.
                  </p>
                ) : (
                  <ul className="tx-places-changes" data-testid="places-changes">
                    {lines.map((line) => (
                      <li key={line.key} className="tx-places-changes__row">
                        <span className="tx-places-changes__text">
                          <strong>{line.place}</strong>
                          {line.level !== null && ` (${line.level})`}. {line.what}:{' '}
                          {line.from !== null && `${line.from} → `}
                          {line.to}
                          {replaced?.has(line.key) === true && (
                            <>
                              <br />
                              <span data-testid="places-replaces">
                                This version has another value here than the one you made the change
                                on. Saving replaces it: undo your change to keep it.
                              </span>
                            </>
                          )}
                        </span>
                        <Button
                          size="sm"
                          icon={Undo2}
                          aria-label={`Undo ${line.what.toLowerCase()} of ${line.place}`}
                          aria-disabled={locked || undefined}
                          onClick={() => {
                            undo(new Set([line.key]));
                          }}
                        >
                          Undo
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>

            {check !== null && (
              <Card as="section" aria-labelledby={`${baseId}-checks`}>
                <CardHeader id={`${baseId}-checks`} title="Before you save" size="title" />
                <div className="tx-places__fields" role="status" data-testid="places-checks">
                  {!check.ok && (
                    <Banner tone="danger" title="These changes cannot be saved yet">
                      <ul className="tx-places-notes" data-testid="places-refusals">
                        {check.refusals.map((refusal, at) => (
                          <li key={`${String(at)}:${refusal.code}`}>{refusal.message}</li>
                        ))}
                      </ul>
                    </Banner>
                  )}
                  {check.ok &&
                    (['public', 'warning'] as const).map((tone) => {
                      const effects = check.effects.filter((effect) => effect.tone === tone);
                      return (
                        effects.length > 0 && (
                          <Banner
                            key={tone}
                            tone="warn"
                            title={
                              tone === 'public'
                                ? 'Visitors will see more than before'
                                : 'This changes something else'
                            }
                          >
                            <ul className="tx-places-notes" data-testid={`places-${tone}`}>
                              {effects.map((effect) => (
                                <li key={effect.key}>{effect.message}</li>
                              ))}
                            </ul>
                          </Banner>
                        )
                      );
                    })}
                  {check.ok && (
                    <MapFindings
                      findings={check.warnings}
                      label="New warnings of the map checker"
                      tone="warning"
                      testId="places-warnings"
                    />
                  )}
                  {check.ok && check.effects.length === 0 && check.warnings.length === 0 && (
                    <p>The map checker found nothing against these changes.</p>
                  )}
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>
    </EditorPage>
  );
}

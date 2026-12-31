import {
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import type { Ref } from 'react';
import {
  PLACE_KIND_LABELS,
  placeTitle,
  versionLabel,
  type changeLines,
  type DraftFindings,
  type Effect,
  type newPlaceStart,
  type PlaceRow,
} from '../../lib/wayfindingPlaces.ts';
import { Undo2 } from '../../ui/icons.ts';
import { Banner, Button, Card, CardHeader, Field, SearchField, Select } from '../../ui/index.ts';
import { MapFindings } from './MapFindings.tsx';

// The cards of the place editor that only show what it holds and say what was pressed
// (PlaceEditor.tsx keeps every state, the draft and the save: FCX-03). `baseId` is the editor's
// own, so each card's heading keeps the id its section is named by.

/** Places the list shows at once: a map may have thousands, and a search finds the rest. */
const LISTED = 100;

export interface PlacesCardProps {
  readonly baseId: string;
  /** The version open, and the ones a member may start from instead. */
  readonly version: WayfindingVersionDto;
  readonly choices: readonly WayfindingVersionDto[];
  /** A save or another version is on its way: no other version is chosen meanwhile. */
  readonly busy: boolean;
  readonly startRef: Ref<HTMLSelectElement>;
  readonly onOpen: (versionId: string) => void;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  /** The places the search finds, as the edits leave them. */
  readonly found: readonly PlaceRow[];
  readonly selectedRef: string | null;
  /** The keys (`wayfindingRefKey`) of the places with a change. */
  readonly changed: ReadonlySet<string>;
  readonly onSelect: (ref: string) => void;
}

/** "Places": the version to start from, the search and the list. */
export function PlacesCard({
  baseId,
  version,
  choices,
  busy,
  startRef,
  onOpen,
  query,
  onQuery,
  found,
  selectedRef,
  changed,
  onSelect,
}: PlacesCardProps) {
  return (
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
              value={version.id}
              disabled={busy}
              data-testid="places-start-from"
              onChange={(event) => {
                onOpen(event.target.value);
              }}
            >
              {[...(choices.some(({ id }) => id === version.id) ? [] : [version]), ...choices].map(
                (version) => (
                  <option key={version.id} value={version.id}>
                    {versionLabel(version)}
                  </option>
                ),
              )}
            </Select>
          )}
        </Field>
        <SearchField
          label="Find a place"
          placeholder="Name, code, level or kind…"
          value={query}
          onChange={onQuery}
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
                    onSelect(row.ref);
                  }}
                >
                  <span>{placeTitle(row.name)}</span>
                  <span className="tx-places-list__meta">
                    {[
                      row.code,
                      PLACE_KIND_LABELS[row.kind],
                      row.level,
                      row.audience === 'hidden' ? 'Hidden' : null,
                      row.added === true
                        ? 'New'
                        : changed.has(wayfindingRefKey(row.ref))
                          ? 'Changed'
                          : null,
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
  );
}

/**
 * What "Add a place" asks: where it stands. By a click on the picture under it, or by its button,
 * which is the keyboard's way: the place is put down there and moved in metres in its fields.
 */
export function AddPlacePanel({
  panelRef,
  start,
  locked,
  onPut,
  onCancel,
}: {
  /** Takes the focus when the panel opens. */
  readonly panelRef: Ref<HTMLDivElement>;
  /** Where the button puts it, by `newPlaceStart`. */
  readonly start: ReturnType<typeof newPlaceStart>;
  readonly locked: boolean;
  readonly onPut: (to: WayfindingCoordinate) => void;
  readonly onCancel: () => void;
}) {
  return (
    <div
      ref={panelRef}
      className="tx-places-adding"
      role="group"
      aria-label="Where the new place stands"
      tabIndex={-1}
      data-testid="places-adding"
    >
      <p>
        {start === null
          ? 'This level has no path, so no route could reach a place on it. Choose another level.'
          : `Click on the picture where the new place stands. Without a mouse: ${start === 'picture' ? 'choose a place of this level in the list first, and a button here puts the new one where that one stands.' : 'put it down with the button, then move it by metres under “Position”.'}`}
      </p>
      <div className="tx-places-adding__actions">
        {start !== null && start !== 'picture' && (
          <Button
            size="sm"
            aria-disabled={locked || undefined}
            onClick={() => {
              onPut(start.position);
            }}
            data-testid="places-put"
          >
            {start.at === 'path'
              ? 'Put it on a path of this level'
              : `Put it at “${placeTitle(start.at.name)}”`}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export interface ChangesCardProps {
  readonly baseId: string;
  readonly lines: ReturnType<typeof changeLines>;
  /** The lines whose value another version has changed too, once the edits were put on it. */
  readonly replaced: ReadonlySet<string> | null;
  readonly locked: boolean;
  /** The group that takes the focus when an undone change takes its button away. */
  readonly draftRef: Ref<HTMLDivElement>;
  readonly onUndo: (keys: ReadonlySet<string>) => void;
  readonly onUndoAll: () => void;
  /** The changes of rooms that wait for a choice: chosen again, by the room's reference. */
  readonly waiting: ReadonlySet<string>;
  readonly onKeep: (ref: string) => void;
}

/** "Changes": every change with its undo. */
export function ChangesCard({
  baseId,
  lines,
  replaced,
  locked,
  draftRef,
  onUndo,
  onUndoAll,
  waiting,
  onKeep,
}: ChangesCardProps) {
  return (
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
                onUndoAll();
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
                  {line.level !== null && ` (${line.level})`}. {line.what}
                  {line.to === null ? '.' : ': '}
                  {line.from !== null && `${line.from} → `}
                  {line.to}
                  {replaced?.has(line.key) === true && (
                    <>
                      <br />
                      <span data-testid="places-replaces">
                        This version has another value here than the one you made the change on.
                        Saving replaces it: undo your change to keep it.
                      </span>
                    </>
                  )}
                  {line.undoneWith !== undefined && ` Undone with “${line.undoneWith}”.`}
                </span>
                {waiting.has(line.key) && (
                  <Button
                    size="sm"
                    aria-label={`Keep my change: ${line.what.toLowerCase()} of ${line.place}`}
                    aria-disabled={locked || undefined}
                    onClick={() => {
                      onKeep(line.edit.ref);
                    }}
                  >
                    Keep my change
                  </Button>
                )}
                {line.undoneWith === undefined && (
                  <Button
                    size="sm"
                    icon={Undo2}
                    aria-label={
                      line.edit.edit === 'add'
                        ? `Undo adding ${line.place}`
                        : line.edit.edit === 'remove'
                          ? `Undo removing ${line.place}`
                          : `Undo ${line.what.toLowerCase()} of ${line.place}`
                    }
                    aria-disabled={locked || undefined}
                    onClick={() => {
                      onUndo(new Set([line.key]));
                    }}
                  >
                    Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

const EFFECT_TITLES: { readonly [T in Effect['tone']]: string } = {
  public: 'Visitors will see more than before',
  emergency: 'Check these emergency places',
  warning: 'This changes something else',
};

/** Whether a check says that nothing is in the way of these changes. */
export const foundNothing = (check: DraftFindings | null | undefined): boolean =>
  check?.ok === true && check.effects.length === 0 && check.warnings.length === 0;

/** "Before you save": what the checker says of the draft, and what the draft does to others. */
export function ChecksCard({
  baseId,
  check,
  checking,
  slow,
  news,
  onCheckAgain,
}: {
  readonly baseId: string;
  /** What the last check said, or null: there was none yet, or it could not be made. */
  readonly check: DraftFindings | null;
  /** The changes as they are now were not checked yet: `check` is of those before. */
  readonly checking: boolean;
  /** This check takes long: only then is a screen reader told that it runs. */
  readonly slow: boolean;
  /** That nothing was found is told as well, and not again at each pause in typing. */
  readonly news: boolean;
  readonly onCheckAgain: () => void;
}) {
  const nothing = !checking && foundNothing(check) && (
    <p>The map checker found nothing against these changes.</p>
  );
  return (
    <Card as="section" aria-labelledby={`${baseId}-checks`}>
      <CardHeader
        id={`${baseId}-checks`}
        title="Before you save"
        size="title"
        actions={
          <span className="tx-small tx-muted" data-testid="places-checking">
            <span role="status">{checking && slow && 'Checking…'}</span>
            {checking && !slow && 'Checking…'}
          </span>
        }
      />
      <div className="tx-places__fields" role="status" data-testid="places-checks">
        {check === null && !checking && (
          <Banner tone="warn" title="Could not check these changes">
            <p>The check did not finish, so they cannot be saved yet. Nothing is lost.</p>
            <Button size="sm" onClick={onCheckAgain} data-testid="places-check-again">
              Check again
            </Button>
          </Banner>
        )}
        {check?.ok === false && (
          <Banner tone="danger" title="These changes cannot be saved yet">
            <ul className="tx-places-notes" data-testid="places-refusals">
              {check.refusals.map((refusal, at) => (
                <li key={`${String(at)}:${refusal.code}`}>{refusal.message}</li>
              ))}
            </ul>
          </Banner>
        )}
        {check?.ok === true &&
          (['public', 'emergency', 'warning'] as const).map((tone) => {
            const effects = check.effects.filter((effect) => effect.tone === tone);
            return (
              effects.length > 0 && (
                <Banner key={tone} tone="warn" title={EFFECT_TITLES[tone]}>
                  <ul className="tx-places-notes" data-testid={`places-${tone}`}>
                    {effects.map((effect) => (
                      <li key={effect.key}>{effect.message}</li>
                    ))}
                  </ul>
                </Banner>
              )
            );
          })}
        {check?.ok === true && (
          <MapFindings
            findings={check.warnings}
            label="New warnings of the map checker"
            tone="warning"
            testId="places-warnings"
          />
        )}
        {news && nothing}
      </div>
      {!news && nothing}
    </Card>
  );
}

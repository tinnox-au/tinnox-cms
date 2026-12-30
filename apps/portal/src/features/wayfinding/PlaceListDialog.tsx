import type { WayfindingMapDto, WayfindingVersionDto } from '@tinnox/contracts';
import {
  applyWayfindingPlaceEdits,
  type CheckedWayfindingMap,
  type WayfindingPlaceListMatch,
} from '@tinnox/domain';
import { useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useFileDrop } from '../../hooks/useFileDrop.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { pageInfo } from '../../lib/listView.ts';
import {
  changesEmergency,
  editsOf,
  PLACE_LIST_ACCEPT,
  PLACE_LIST_SEVERAL,
  PLACE_LIST_VIEWS,
  placeListKey,
  placeListSummary,
  placeRowId,
  readPlaceFile,
  readPlaceText,
  refusedPlaces,
  roomsOfList,
  whereOfPlace,
  viewOf,
  type PlaceListRead,
  type PlaceListView,
} from '../../lib/placeList.ts';
import { checkStoredDocument, type CheckedHere, type MapFinding } from '../../lib/wayfinding.ts';
import { PLACE_KIND_LABELS } from '../../lib/wayfindingPlaces.ts';
import { isStale, type WriteErrorWords } from '../../lib/writeFailure.ts';
import {
  Banner,
  Button,
  cx,
  DataTable,
  Dialog,
  Field,
  Pagination,
  Segmented,
  Textarea,
  useToast,
  WriteErrorNotice,
  type DataTableColumn,
} from '../../ui/index.ts';
import { MapFindings } from './MapFindings.tsx';
import { RoomsNotice } from './RoomsNotice.tsx';
import { useAskBeforeDiscard } from './useAskBeforeDiscard.tsx';
import './wayfinding.css';

/** What a list is held against. */
export interface PlaceListBase {
  readonly checked: CheckedWayfindingMap;
  /** How many versions the page saw the map have when it chose this one (409 `stale`). */
  readonly versionsSeen: number;
}

export interface PlaceListDialogProps {
  readonly map: WayfindingMapDto;
  /** The version whose places the list changes; null keeps the dialog closed. */
  readonly base: PlaceListBase | null;
  readonly onClose: () => void;
  /** After the server stored the new draft; the dialog has closed. */
  readonly onSaved: (version: WayfindingVersionDto, checked: CheckedHere) => void;
  /** Reads the versions again: a save's answer was lost (SCR-11), or another version came first. */
  readonly onReread: () => void;
}

interface ListDraft {
  /** The list as read; `name` is the file's, or how many were dropped; null for a pasted list. */
  readonly picked: { readonly name: string | null; readonly read: PlaceListRead } | null;
  /** The text in the paste field; empty once a file was chosen. */
  readonly pasted: string;
  /** The rows to save, by `placeRowId`: every change, until the member takes one out. */
  readonly kept: ReadonlySet<string>;
  /** Unticked places in a paste, by reference or by the contents of a new row. */
  readonly out: ReadonlySet<string>;
  /** Why the map the rows make was refused, here or by the server. */
  readonly faults: readonly MapFinding[];
}

/** What one press of Save sends, and what the page keeps of it once stored. */
interface ListValue {
  readonly checked: CheckedWayfindingMap;
  readonly versionsSeen: number;
  readonly here: CheckedHere;
}

const NO_PLACES: ReadonlySet<string> = new Set();
const START: ListDraft = { picked: null, pasted: '', kept: new Set(), out: NO_PLACES, faults: [] };
const startDraft = (): ListDraft => START;
const changed = (draft: ListDraft) => draft.picked !== null;

const PAGE_SIZE = 50;
const NO_MATCHES: readonly WayfindingPlaceListMatch[] = [];
const listed = (picked: ListDraft['picked']) =>
  picked?.read.ok === true ? picked.read.matches : NO_MATCHES;

const SAVE_WORDS: WriteErrorWords = {
  refused: 'The list was not saved',
  unconfirmed: 'The save could not be confirmed',
  reread: 'The versions are read again: look for a new draft there before you save the list again.',
  stale: {
    title: 'This map has a newer version',
    detail:
      'Another version was added after you opened this list, so nothing was saved. Close this window and press Update from a list again: the list is then compared with the newest version.',
  },
};

const NOTHING_HERE: { readonly [V in PlaceListView]: string } = {
  add: 'No row adds a place.',
  change: 'No row changes a place.',
  left: 'No rows were left out.',
  same: 'No rows are unchanged.',
};

const rowName = (match: WayfindingPlaceListMatch) =>
  match.outcome === 'add' ? match.to.name : 'place' in match ? match.place.name : match.label;

const COLUMNS: readonly DataTableColumn<WayfindingPlaceListMatch>[] = [
  { id: 'row', header: 'Row', numeric: true, cell: (match) => String(match.row) },
  {
    id: 'place',
    header: 'Place',
    cell: (match) =>
      match.outcome === 'add' ? (
        <span className="tx-wf-list__cell tx-wf-list__cell--place">
          <span>{match.to.name}</span>
          <span className="tx-muted">
            {match.to.code === null ? match.level : `${match.to.code}, ${match.level}`}
          </span>
        </span>
      ) : 'place' in match ? (
        <span className="tx-wf-list__cell tx-wf-list__cell--place">
          <span>{match.place.name}</span>
          <span className="tx-muted">Reference {match.place.ref}</span>
          <span className="tx-muted">
            {match.place.code === null
              ? match.place.level
              : `${match.place.code}, ${match.place.level}`}
          </span>
        </span>
      ) : (
        <span className="tx-wf-list__cell tx-wf-list__cell--place">{match.label}</span>
      ),
  },
  {
    id: 'what',
    header: 'What happens',
    cell: (match) => (
      <span className="tx-wf-list__cell">
        {match.outcome === 'add' ? (
          <>
            <span>{PLACE_KIND_LABELS[match.to.kind]} · Starts hidden</span>
            <span className="tx-muted">{match.message}</span>
          </>
        ) : 'place' in match ? (
          <>
            {match.change.name !== undefined && <span>New name: {match.change.name}</span>}
            {match.change.kind !== undefined && (
              <span>
                New use: {PLACE_KIND_LABELS[match.change.kind]}, was{' '}
                {PLACE_KIND_LABELS[match.place.kind]}
              </span>
            )}
            {match.outcome === 'unchanged' && <span>Stays as it is</span>}
            {match.notes.map((note) => (
              <span key={note} className="tx-muted">
                {note}
              </span>
            ))}
          </>
        ) : (
          <>
            <span>{match.outcome === 'unmatched' ? 'Not matched' : 'Refused'}</span>
            <span className="tx-muted">{match.message}</span>
          </>
        )}
      </span>
    ),
  },
];

/**
 * Adds hidden places and changes names and uses from a spreadsheet saved as CSV (`map.write`; plan
 * step 5.6). The file is read in the browser and never sent. Every row is shown with what it would
 * do before anything is saved, single rows can be taken out, and the rows that are kept make a new
 * draft, which the server checks as any import and an Admin or Owner publishes.
 */
export function PlaceListDialog({ map, base, onClose, onSaved, onReread }: PlaceListDialogProps) {
  const toast = useToast();
  const formId = useId();
  const open = base !== null;
  const subject = useOpening(open);
  // The opening a file is being read in: a read still under way when the window is closed is
  // not the next opening's.
  const [readingIn, setReadingIn] = useState<string | null>(null);
  const reading = readingIn === subject;
  // Counts the picks: the file chosen last is the one shown, whichever read ends last.
  const picks = useRef(0);
  const [view, setView] = useState<PlaceListView>('change');
  const [page, setPage] = useState(1);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, ListDraft, ListValue>) =>
      api.importWayfindingVersion(map.id, value.checked, value.versionsSeen),
    onSaved: (version, { value }) => {
      onClose();
      onSaved(version, value.here);
      toast.success('Places saved as a new draft', {
        detail: 'Visitors do not see it until it is published.',
      });
    },
    onFailed: (reason, { draft, value }) => {
      if (isStale(reason)) onReread();
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      if (reason.details.length === 0) return;
      form.dismissFailure();
      form.edit({
        ...draft,
        faults: refusedPlaces(reason.details, value.checked.map, listed(draft.picked)),
      });
    },
    reread: onReread,
  });
  const { picked, pasted, kept, faults } = form.draft;
  const leaving = useAskBeforeDiscard({
    entered: form.dirty,
    onClose,
    lost: 'Nothing is saved, and the list in this window is lost.',
    testId: 'wayfinding-place-list-discard',
  });
  const read = picked?.read ?? null;
  const matches = listed(picked);
  const rooms = useMemo(
    () => (base === null ? [] : roomsOfList(base.checked.map, matches, kept)),
    [base, matches, kept],
  );
  const ready = kept.size > 0 && faults.length === 0 && !reading;

  /** A new file starts afresh. A paste remembers unticked rows even when they move. */
  const show = (
    name: string | null,
    text: string,
    next: PlaceListRead,
    out: ReadonlySet<string> = NO_PLACES,
  ) => {
    const found = next.ok ? next.matches : NO_MATCHES;
    form.edit({
      picked: { name, read: next },
      pasted: text,
      out,
      kept: new Set(
        found.flatMap((match) => {
          const key = placeListKey(match);
          return key !== null && !out.has(key) ? [placeRowId(match)] : [];
        }),
      ),
      faults: [],
    });
    const views = found.map(viewOf);
    setView(
      found.some(changesEmergency)
        ? 'change'
        : (PLACE_LIST_VIEWS.find((choice) => views.includes(choice)) ?? 'same'),
    );
    setPage(1);
  };

  const take = async (files: readonly File[]) => {
    const [file] = files;
    if (form.locked || leaving.asking || file === undefined || base === null) return;
    picks.current += 1;
    const mine = picks.current;
    setReadingIn(subject);
    const next: PlaceListRead =
      files.length > 1
        ? { ok: false, message: PLACE_LIST_SEVERAL }
        : await readPlaceFile(file, base.checked);
    if (picks.current !== mine) return;
    setReadingIn(null);
    show(files.length === 1 ? file.name : `${String(files.length)} files`, '', next);
  };
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // The same file, once changed, can be chosen again (a browser sends no change event for a
    // file it still holds). Its name is shown below.
    event.target.value = '';
    void take(files);
  };
  // Mounted while the window is closed too: a file dropped on the page then is ignored, where the
  // browser would leave the portal to open it.
  const dragging = useFileDrop((files) => void take(files)) && !form.locked && !leaving.asking;

  const paste = (text: string) => {
    if (form.locked || reading || base === null) return;
    if (text.trim() === '') form.edit({ ...START, pasted: text });
    else {
      // The same list, a key later: a row taken out is not put back by typing in another, by a
      // line pasted above it, or by a moment in which the text could not be read (a quotation
      // mark not yet closed).
      const out = picked?.name === null ? form.draft.out : NO_PLACES;
      show(null, text, readPlaceText(text, base.checked), out);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || base === null || !ready) return;
    const result = applyWayfindingPlaceEdits(base.checked, editsOf(matches, kept));
    if (!result.ok) {
      form.edit({
        ...form.draft,
        faults: result.refusals.map((refusal, at) => ({
          key: `${String(at)}:${refusal.code}`,
          ...(refusal.ref === null
            ? { where: 'The whole map', feature: null }
            : whereOfPlace(refusal.ref, matches)),
          message: refusal.message,
          code: null,
        })),
      });
      return;
    }
    form.submit({
      checked: result.checked,
      versionsSeen: base.versionsSeen,
      here: checkStoredDocument(result.checked.map),
    });
  };

  const inView = matches.filter((match) => viewOf(match) === view);
  const info = pageInfo(inView.length, page, PAGE_SIZE);
  const total = (of: PlaceListView) => matches.filter((match) => viewOf(match) === of).length;
  const additions = total('add');
  return (
    <>
      <Dialog
        open={open}
        onClose={leaving.requestClose}
        size="lg"
        title={`Update the places of ${map.name} from a list`}
        description="Save keeps all ticked rows together in one draft. Visitors see nothing new until it is published."
        drafts={[form]}
        testId="wayfinding-place-list-dialog"
        footer={
          <>
            <Button onClick={leaving.requestClose} aria-disabled={form.pending || undefined}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formId}
              busy={form.pending}
              aria-disabled={!ready || undefined}
              data-testid="wayfinding-place-list-submit"
            >
              Save as draft
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="tx-stack"
          noValidate
          onSubmit={submit}
          onKeyDown={(event) => {
            // Enter at a row's box or at "Rows to show" would press "Save as draft" for the form.
            const { target } = event;
            if (
              event.key === 'Enter' &&
              target instanceof HTMLInputElement &&
              (target.type === 'checkbox' || target.type === 'radio')
            ) {
              event.preventDefault();
            }
          }}
        >
          <WriteErrorNotice failure={form.failure} {...SAVE_WORDS} />
          <div className="tx-wf-list__help">
            <p>
              The first row names the columns. Reference finds a place. If it is blank, Room code on
              the given Level and Building finds it. Only Name and Use can change. A blank cell
              keeps the old value.
            </p>
            <p>
              To add a place, leave Reference blank and give its Name, Use, Level, Latitude and
              Longitude. Use decimal degrees with a dot. Leave Room code blank or give a new one.
              New places start hidden.
            </p>
            <p>
              A list cannot remove, move or hide a place, or show a hidden one to visitors. The
              Audience column of a download says who sees each place, and is not read back.
            </p>
            <p>
              It is for rooms and shops. Do not use a list of staff or other people: their names
              would be on the map.
            </p>
          </div>
          <Field
            label="List of places"
            hint="A CSV file saved as UTF-8, up to 1 MiB and 5,000 rows. It is read in this browser and not uploaded."
          >
            {(control) => (
              <div className={cx('tx-wf-drop', dragging && 'is-dragging')}>
                <input
                  {...control}
                  // The emptied picker says "No file chosen": the line below says which it took.
                  aria-describedby={
                    picked === null || picked.name === null || reading
                      ? control['aria-describedby']
                      : `${control['aria-describedby'] ?? ''} ${formId}-file`.trim()
                  }
                  type="file"
                  accept={PLACE_LIST_ACCEPT}
                  className="tx-wf-file"
                  disabled={form.locked}
                  data-testid="wayfinding-place-list-file"
                  onChange={pick}
                />
                <p>{dragging ? 'Drop the file to read it' : 'or drag it onto this window'}</p>
              </div>
            )}
          </Field>
          <Field
            label="Or paste the list"
            hint="Copy the cells in the spreadsheet, with the row that names the columns."
          >
            {(control) => (
              <Textarea
                {...control}
                value={pasted}
                readOnly={form.locked || reading}
                spellCheck={false}
                autoComplete="off"
                data-testid="wayfinding-place-list-paste"
                onChange={(event) => {
                  paste(event.target.value);
                }}
              />
            )}
          </Field>
          <div aria-live="polite" className="tx-stack" data-testid="wayfinding-place-list-result">
            {reading && <p className="tx-muted">Reading the list…</p>}
            {!reading && picked !== null && picked.name !== null && (
              <p className="tx-muted tx-wf-list__file" id={`${formId}-file`}>
                Last chosen: {picked.name}
              </p>
            )}
            {!reading && read?.ok === false && (
              <Banner tone="danger" title="This list cannot be used">
                <p data-testid="wayfinding-place-list-refusal">{read.message}</p>
              </Banner>
            )}
            {!reading && read?.ok === true && (
              <p data-testid="wayfinding-place-list-summary">
                {placeListSummary(matches, kept).join(' ')}
              </p>
            )}
            {!reading && read?.ok === true && read.unread.length > 0 && (
              <p className="tx-muted" data-testid="wayfinding-place-list-unread">
                Columns not read: {read.unread.slice(0, 10).join(', ')}
                {read.unread.length > 10 && ` and ${String(read.unread.length - 10)} more`}.
              </p>
            )}
            {faults.length > 0 && (
              <Banner tone="danger" title="These changes cannot be saved">
                <p>Take out the rows named below, or correct the list and add it again.</p>
              </Banner>
            )}
            {/* The notice above is read out and says to look below: the rows themselves are not. */}
            {faults.length > 0 && (
              <div aria-live="off">
                <MapFindings
                  findings={faults}
                  label="What was refused"
                  tone="fault"
                  testId="wayfinding-place-list-faults"
                />
              </div>
            )}
            {/* Inside the region, so a screen reader says what a ticked row or a new list does to rooms. */}
            {!reading && <RoomsNotice rooms={rooms} testId="wayfinding-place-list-rooms" />}
          </div>
          {!reading && read?.ok === true && (
            <>
              <Segmented
                label="Rows to show"
                className="tx-wf-list__views"
                value={view}
                disabled={form.locked}
                onChange={(next) => {
                  setView(next);
                  setPage(1);
                }}
                options={[
                  ...(additions === 0
                    ? []
                    : [{ value: 'add' as const, label: `New places (${String(additions)})` }]),
                  { value: 'change', label: `Changes (${String(total('change'))})` },
                  { value: 'left', label: `Left out (${String(total('left'))})` },
                  { value: 'same', label: `Unchanged (${String(total('same'))})` },
                ]}
              />
              {inView.length === 0 ? (
                <p className="tx-muted">{NOTHING_HERE[view]}</p>
              ) : (
                <DataTable
                  caption="Rows of the list"
                  density="compact"
                  columns={COLUMNS}
                  rows={inView.slice((info.page - 1) * PAGE_SIZE, info.page * PAGE_SIZE)}
                  rowId={placeRowId}
                  rowTestId={(match) => `wayfinding-place-list-row-${placeRowId(match)}`}
                  selection={
                    view === 'change' || view === 'add'
                      ? {
                          selected: kept,
                          disabled: form.locked,
                          onChange: (next) => {
                            const out = new Set(form.draft.out);
                            for (const match of inView) {
                              const key = placeListKey(match);
                              if (key === null) continue;
                              if (next.has(placeRowId(match))) out.delete(key);
                              else out.add(key);
                            }
                            // A refused row that is still ticked is still refused, and stays named.
                            const rows = new Set([...next].map((row) => `Row ${row}`));
                            form.edit({
                              ...form.draft,
                              kept: next,
                              out,
                              faults: faults.filter(({ where }) => rows.has(where)),
                            });
                          },
                          rowLabel: (match) => `row ${placeRowId(match)}, ${rowName(match)}`,
                        }
                      : undefined
                  }
                  footer={
                    info.pageCount > 1 ? (
                      <Pagination info={info} onPageChange={setPage} label="Pages of rows" />
                    ) : undefined
                  }
                />
              )}
            </>
          )}
        </form>
      </Dialog>
      {leaving.question}
    </>
  );
}

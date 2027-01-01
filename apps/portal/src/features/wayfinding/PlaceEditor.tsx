import {
  isWayfindingAreaEdit,
  wayfindingRefKey,
  type WayfindingAppDto,
  type WayfindingCoordinate,
  type WayfindingDrawingEdit,
  type WayfindingLinkDto,
  type WayfindingMapDto,
  type WayfindingPlaceEdit,
  type WayfindingPlaceThing,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { wayfindingMapMetres, type CheckedWayfindingMap } from '@tinnox/domain';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { unappliedWork, useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useReread } from '../../hooks/useReread.ts';
import {
  drawingOf,
  hasBegun,
  losesWork,
  newDrawing,
  type AreaDrawing,
} from '../../lib/areaDrawing.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { findingsFromApi } from '../../lib/wayfinding.ts';
import { draftChecker } from '../../lib/wayfindingDrawing.ts';
import {
  addOf,
  changeLines,
  checkDraft,
  draftAreas,
  editedRows,
  editKey,
  findPlaces,
  newPlaceEdit,
  newPlaceStart,
  onFoundSave,
  onVersion,
  openVersion,
  pendingEdits,
  placeRows,
  positionRefusal,
  refusedThing,
  replacedElsewhere,
  roomFixed,
  roomsReturning,
  roomsShown,
  roomValues,
  settledEdits,
  startingVersions,
  withEdit,
  withNamesCleared,
  withoutEdits,
  withoutRooms,
  withRoom,
  withRoomAgain,
  type DraftFindings,
  type OpenedVersion,
  type PlaceRow,
  type RoomShown,
  type RoomsShown,
} from '../../lib/wayfindingPlaces.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { useCan, useCanOnceGiven } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { Plus, RefreshCw } from '../../ui/icons.ts';
import {
  ConfirmDialog,
  Banner,
  Button,
  Card,
  CardHeader,
  ErrorNotice,
  Field,
  Select,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { AreaInspector } from './AreaInspector.tsx';
import { OutlinePanel } from './AreaTools.tsx';
import { MapFindings } from './MapFindings.tsx';
import {
  AddPlacePanel,
  ChangesCard,
  ChecksCard,
  foundNothing,
  PlacesCard,
} from './PlaceEditorCards.tsx';
import { PlaceFields } from './PlaceFields.tsx';
import { PlacePicture } from './PlacePicture.tsx';
import { RoomReturnsDialog } from './RoomReturnsDialog.tsx';
import { isFull, VersionLimitNotice } from './VersionLimitNotice.tsx';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import './places.css';
import './wayfinding.css';

type Edits = readonly WayfindingDrawingEdit[];

const NO_EDITS: Edits = [];
const noEdits = (): Edits => NO_EDITS;
const changesMap = (edits: Edits, opened: OpenedVersion): boolean =>
  pendingEdits(opened.check.checked, edits).length > 0;

/** The pause that ends typing: the whole map is checked then, not at each key. */
const CHECK_AFTER_MS = 300;
/** A check that lasts so long is one a screen reader says. */
const LONG_CHECK_MS = 1_000;
/** How long the changes wait for whether a lost save went through, then may be edited again. */
const REREAD_WITHIN_MS = 15_000;

const SAVE_WORDS: WriteErrorWords = {
  refused: 'The changes were not saved',
  unconfirmed: 'The save could not be confirmed',
  reread:
    'The map is read again to see whether it went through, and your changes wait for that, 15 seconds at most. If they then no longer show as unsaved, they were saved as a new version. If they still do, save again.',
  stale: {
    title: 'Another version of this map was added after you opened it',
    detail:
      'Nothing was saved and your changes are still here. Put them on the newest version, check them, then save again.',
  },
};

/** `SAVE_WORDS.reread` once that read has ended without finding the save. */
const NOT_FOUND_SAVED =
  'Reading the map again did not show that it went through. Save your changes again: if it did go through after all, that save is refused and you can open the newest version.';

const CANCEL_CHANGE = {
  label: 'Cancel this change',
  words: 'If you cancel, this change is not made.',
};
const CANCEL_SHOWING = { ...CANCEL_CHANGE, label: 'Cancel showing' };
const CANCEL_ON_NEWER = {
  label: 'Cancel showing',
  words:
    'If you cancel, your changes that show these rooms, or places in them, are left out. Your other changes stay.',
};

/** Rooms that visitors would see, or by another name, and the draft that waits for a yes to them. */
interface RoomQuestion {
  readonly open: boolean;
  readonly rooms: readonly RoomShown[];
  readonly shown: RoomsShown;
  readonly next: Edits;
  readonly then: () => void;
  readonly cancel: typeof CANCEL_CHANGE;
}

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
 * a place or adds one, changes, moves or removes it, sees every change with its undo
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
  const readOnly = !useCanOnceGiven('map.write');
  const canRemove = useCan('map.write');

  const [opened, setOpened] = useState(initial);
  /** The map's versions, newest first: as many as `opened.versionsSeen`, always. */
  const [versions, setVersions] = useState(read);
  /** What the edits may touch: read again with every version opened. */
  const [uses, setUses] = useState({ apps: readApps, links: readLinks });
  /** The version chosen was not opened: another member's newer one was, for them to see first. */
  const [anotherAdded, setAnotherAdded] = useState(false);
  /** The places of the version the edits were made on, once they were put on another. */
  const [madeOn, setMadeOn] = useState<readonly PlaceRow[] | null>(null);
  /** The edits that were put on it: a place removed since was seen as it is now. */
  const [carried, setCarried] = useState<ReadonlySet<Edits[number]>>(new Set());
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<unknown>(null);
  const [query, setQuery] = useState('');
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [areaRef, setAreaRef] = useState<string | null>(null);
  /** "Add a place" was pressed: the next click on the picture says where it stands. */
  const [placing, setPlacing] = useState(false);
  /** The room being drawn, on the version it was begun on: the draft has nothing of it yet. */
  const [drawn, setDrawn] = useState<{
    readonly on: OpenedVersion;
    readonly state: AreaDrawing;
  } | null>(null);
  /** Where each place the draft adds was put down, by its reference: its moves count from there. */
  const [putAt, setPutAt] = useState<ReadonlyMap<string, WayfindingCoordinate>>(new Map());
  /** What came of the last move or click on the picture: why it was not taken, for one. */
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
  const shownLevel = levels.some(({ ref }) => ref === chosenLevel)
    ? chosenLevel
    : (rows[0]?.levelRef ?? levels[0]?.ref ?? '');

  /**
   * A save made on the version `of` whose answer was lost. While the page reads whether it went
   * through nothing can be changed (an Undo then would be of a change the server may hold). It
   * stays unconfirmed until another version is open.
   */
  const [lost, setLost] = useState<{
    readonly of: OpenedVersion;
    readonly reading: boolean;
  } | null>(null);
  const lostSave = lost?.of === opened ? lost : null;
  /** After a lost answer: when the newest version holds every change, the save went through. */
  const reread = useReread(
    useCallback(
      async (signal: AbortSignal) => {
        setLost({ of: opened, reading: true });
        // By hand: Safari joins two signals (`AbortSignal.any`) only from 17.4.
        const within = new AbortController();
        const end = () => {
          within.abort();
        };
        signal.addEventListener('abort', end);
        const timer = window.setTimeout(end, REREAD_WITHIN_MS);
        try {
          const list = await api.listWayfindingVersions(map.id, within.signal);
          const newest = list[0];
          if (newest === undefined || list.length === opened.versionsSeen) return null;
          const found = await api.getWayfindingVersionDocument(map.id, newest.id, within.signal);
          return { list, fresh: openVersion(newest, list.length, found) };
        } finally {
          window.clearTimeout(timer);
          signal.removeEventListener('abort', end);
          if (!signal.aborted) setLost({ of: opened, reading: false });
        }
      },
      [map.id, opened],
    ),
    (answer) => {
      if (answer === null || changesMap(form.draft, answer.fresh)) return;
      form.edit(onFoundSave(answer.fresh.check.checked, form.draft));
      accepted.current = new Map();
      setLost(null);
      // What had the focus may be drawn again or go. With nothing in focus the page stays put.
      if (window.document.activeElement !== window.document.body) {
        focusAfter.current = draftRef.current;
      }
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
    // Not when a read-only page becomes editable (nothing is changed yet then): the version shown
    // stays, and a save made on an old one is refused.
    reread: () => {
      if (form.draft.length > 0) reread();
    },
  });
  const { draft: edits, dirty } = form;
  // Another version is on its way: an edit made now would be judged on the one before it.
  const reading = opening || lostSave?.reading === true;
  const locked = form.locked || reading;

  // The outlines of a large map are many: they are drawn anew only for a change of an outline.
  const outlines = edits.filter(({ edit }) => edit === 'area_add' || edit === 'area_outline');
  const [drawnWith, setDrawnWith] = useState(outlines);
  if (outlines.length !== drawnWith.length || outlines.some((edit, n) => edit !== drawnWith[n])) {
    setDrawnWith(outlines);
  }
  const areas = useMemo(() => draftAreas(document.areas, drawnWith), [document, drawnWith]);
  const metres = useMemo(() => wayfindingMapMetres(document), [document]);
  // Another version, or an undo of the room that is drawn again, ends the drawing.
  const drawing =
    drawn?.on === opened &&
    canRemove &&
    (drawn.state.isNew ||
      areas.features.some(({ properties }) => properties.ref === drawn.state.ref))
      ? drawn.state
      : null;
  // The level it is drawn on stays in the picture, whatever is chosen in the list meanwhile.
  const levelRef = drawing?.level ?? shownLevel;

  const shown = useMemo(() => editedRows(document, edits), [document, edits]);
  const pending = useMemo(() => pendingEdits(opened.check.checked, edits), [opened, edits]);
  const lines = useMemo(() => changeLines(document, rows, pending), [document, rows, pending]);
  const [checked, setChecked] = useState<{
    readonly of: Edits;
    readonly on: OpenedVersion;
    /** Null: these edits could not be checked. */
    readonly check: DraftFindings | null;
    /** The check took long, or the one before it did not say that nothing was found. */
    readonly news: boolean;
  } | null>(null);
  // What was found goes with the last change: it says nothing of the next draft.
  if (pending.length === 0 && checked !== null) setChecked(null);
  /** The edits whose check takes long. */
  const [slow, setSlow] = useState<Edits | null>(null);
  const [checker] = useState(draftChecker);
  useEffect(
    () => () => {
      checker.stop();
    },
    [checker],
  );
  const [checkAgain, setCheckAgain] = useState(0);
  useEffect(() => {
    if (pending.length === 0) return undefined;
    let current = true;
    let long = false;
    let timer = window.setTimeout(() => {
      timer = window.setTimeout(() => {
        long = true;
        setSlow(pending);
      }, LONG_CHECK_MS);
      const tell = (check: DraftFindings | null) => {
        if (!current) return;
        setChecked((before) => ({
          of: pending,
          on: opened,
          check,
          news: long || !foundNothing(before?.check),
        }));
      };
      checker.check({ opened, edits: pending, uses, tell });
    }, CHECK_AFTER_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [checker, opened, pending, uses, checkAgain]);
  // What the last check said stays while the next one waits, but never for another version, and
  // a save waits for the check of the very edits it sends.
  const check = pending.length > 0 && checked?.on === opened ? checked.check : null;
  const checkedNow = checked?.of === pending;
  const replaced = useMemo(
    () =>
      madeOn === null
        ? null
        : replacedElsewhere(
            madeOn,
            rows,
            pending.filter((edit) => edit.edit !== 'remove' || carried.has(edit)),
          ),
    [madeOn, carried, rows, pending],
  );
  const changed = useMemo(
    () =>
      new Set(
        pending.flatMap((edit) => (isWayfindingAreaEdit(edit) ? [] : [wayfindingRefKey(edit.ref)])),
      ),
    [pending],
  );

  // By what a place is called now or was before the edits, so a renamed one stays in the list.
  const matches = new Set(
    [...findPlaces(shown, query), ...findPlaces(rows, query)].map(({ ref }) => ref),
  );
  const found = shown.filter(({ ref }) => matches.has(ref));
  const selected = shown.find((row) => row.ref === selectedRef) ?? null;
  const add = selected?.added === true ? addOf(edits, selected.ref) : null;
  const savedRow =
    selected !== null && add !== null
      ? { ...selected, position: putAt.get(add.ref) ?? selected.position }
      : (rows.find((row) => row.ref === selectedRef) ?? null);
  const refusals = check?.ok === false ? check.refusals : [];
  const errors = new Map<WayfindingPlaceThing, string>();
  /** The changes of rooms that wait for a choice. */
  const waiting = new Set<string>();
  for (const refusal of refusals) {
    const edit = refusal.index === null ? undefined : checked?.of[refusal.index];
    if (
      edit !== undefined &&
      ['area_changed', 'area_disagrees', 'area_exists'].includes(refusal.code)
    ) {
      waiting.add(editKey(edit));
    }
    const thing = edit === undefined ? null : refusedThing(edit, refusal);
    if (
      edit !== undefined &&
      thing !== null &&
      selected !== null &&
      wayfindingRefKey(edit.ref) === wayfindingRefKey(selected.ref)
    ) {
      errors.set(thing, refusal.message);
    }
  }

  const { choices } = startingVersions(versions);
  const used = opened.versionsSeen;
  const full = isFull(used);
  // What is being drawn is in no save: it is applied or cancelled first.
  const savable =
    dirty && checkedNow && check?.ok === true && !full && !reading && drawing === null;

  /** The rooms the draft shows: the member said yes to each. */
  const accepted = useRef<RoomsShown>(new Map());
  const [question, setQuestion] = useState<RoomQuestion | null>(null);
  // A yes gives the field its text back, and the browser puts the caret at the start of it: it
  // goes back behind what was typed, once the question has closed.
  const caret = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (question?.open !== false) return;
    caret.current?.();
    caret.current = null;
  }, [question]);
  /**
   * Takes `to` as the draft, then does `then`. When it would show visitors a room that nobody
   * accepted, it asks first, and the draft stays as it is until the member says yes.
   */
  const take = (to: Edits, then: () => void, cancel = CANCEL_CHANGE) => {
    const next = settledEdits(opened.check.checked, to);
    const shown = roomsShown({ opened, edits: next }, accepted.current);
    const rooms = roomsReturning(shown, accepted.current);
    if (rooms.length > 0) {
      const field = window.document.activeElement;
      const at = field instanceof HTMLInputElement ? field.selectionStart : null;
      const typed = () => {
        if (at !== null)
          caret.current = () => (field as HTMLInputElement).setSelectionRange(at, at);
        then();
      };
      setQuestion({ open: true, rooms, shown, next, then: typed, cancel });
    } else if (form.edit(next)) {
      accepted.current = shown;
      then();
    }
  };

  /** A yes to the question: `next` is the draft, and `shown` are the rooms it shows. */
  const answer = (next: Edits, shown: RoomsShown) => {
    if (question === null) return;
    setQuestion({ ...question, open: false });
    if (locked || !form.edit(next)) return;
    accepted.current = shown;
    question.then();
  };

  const edit = (next: WayfindingPlaceEdit) => {
    setMoveRefused(null);
    if (locked) return;
    const then = () => {
      if (next.edit !== 'remove') return;
      focusNext.current = 'changes';
      setSelectedRef(null);
    };
    const shows = next.edit === 'audience' && next.to === 'public';
    take(withEdit(rows, edits, next), then, shows ? CANCEL_SHOWING : CANCEL_CHANGE);
  };
  const undo = (keys: ReadonlySet<string>) => {
    setMoveRefused(null);
    if (locked) return;
    const left = withoutEdits(edits, keys);
    // The button pressed goes with its change.
    const then = () => {
      take(left, () => draftRef.current?.focus());
    };
    // The room that is drawn again goes with it, and the drawing.
    const ends =
      drawing?.isNew === false &&
      losesWork(drawing) &&
      !draftAreas(document.areas, left).features.some(
        ({ properties: { ref } }) => ref === drawing.ref,
      );
    if (ends) setLosing({ does: 'undo adding the room', then });
    else then();
  };
  const changeRoom = (next: Edits) => {
    setMoveRefused(null);
    if (!locked) take(next, () => undefined);
  };
  const select = (ref: string) => {
    setMoveRefused(null);
    setSelectedRef(ref);
    const level = shown.find((row) => row.ref === ref)?.levelRef;
    if (level !== undefined) setChosenLevel(level);
  };

  /** A place let go on the picture: taken when the checker takes it, else put back, and why. */
  const move = (ref: string, to: WayfindingCoordinate) => {
    if (locked) return;
    const next: WayfindingPlaceEdit = { edit: 'position', ref, to };
    const refusal = positionRefusal(opened, withEdit(rows, edits, next), ref);
    if (refusal === null) edit(next);
    else setMoveRefused(`Not moved. ${refusal}`);
  };

  /** A new place put down on the level shown: added when it may stand there, else why not. */
  const put = (to: WayfindingCoordinate) => {
    if (locked) return;
    const next = newPlaceEdit(levelRef, to);
    const refusal = positionRefusal(opened, [...edits, next], next.ref);
    if (refusal !== null) {
      setMoveRefused(`Not added. ${refusal}`);
      return;
    }
    edit(next);
    setPutAt(new Map(putAt).set(next.ref, to));
    setSelectedRef(next.ref);
    // A search for another place would leave the new one out of the list.
    setQuery('');
    setPlacing(false);
    focusNext.current = 'name';
  };
  const start = useMemo(
    () => (placing ? newPlaceStart(document, levelRef, selected) : null),
    [placing, document, levelRef, selected],
  );

  /** What the draft calls a room. */
  const roomCalled = (ref: string) => {
    const name = roomValues(opened.check.checked, edits, ref)?.name ?? null;
    return name === null ? 'the room with no name' : `“${name}”`;
  };
  const draw = (state: AreaDrawing | null) => {
    setMoveRefused(null);
    if (state === null || locked) return;
    setPlacing(false);
    setDrawn({ on: opened, state });
  };
  /**
   * The tool closes, and the keyboard is back at the button that opened it; or at what is said of the
   * outline, where a second press of Enter on "Apply" opens nothing.
   */
  const endDrawing = (said: string | null) => {
    setMoveRefused(said);
    setDrawn(null);
    focusLauncher.current =
      said !== null ? saidRef : drawing?.isNew === true ? addRoomRef : outlineRef;
  };
  const begun = drawing !== null && hasBegun(drawing);
  const drawingCalled =
    drawing === null || drawing.isNew
      ? 'New room'
      : (roomValues(opened.check.checked, edits, drawing.ref)?.name ?? 'Room with no name');
  /** What waits for the answer whether the drawing may be lost. */
  const [losing, setLosing] = useState<{
    readonly does: 'stop drawing' | 'open another version' | 'undo adding the room';
    readonly then: () => void;
  } | null>(null);
  const addRoomRef = useRef<HTMLButtonElement>(null);
  const outlineRef = useRef<HTMLButtonElement>(null);
  const saidRef = useRef<HTMLParagraphElement>(null);
  const focusLauncher = useRef<RefObject<HTMLElement | null> | null>(null);
  // Once the list of rooms, with its button, is there again.
  useEffect(() => {
    if (drawing !== null) return;
    if (focusLauncher.current !== null) {
      (focusLauncher.current.current ?? addRoomRef.current)?.focus();
    }
    focusLauncher.current = null;
  }, [drawing]);

  const addRef = useRef<HTMLButtonElement>(null);
  const addingRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  // Wait for the name field to appear or the removed place's fields to collapse. Focusing
  // Changes before they collapse can leave it behind the sticky header on a phone.
  const focusNext = useRef<'name' | 'changes' | null>(null);
  useEffect(() => {
    if (placing) addingRef.current?.focus();
  }, [placing]);
  useEffect(() => {
    if (focusNext.current === 'name') nameRef.current?.focus();
    if (focusNext.current === 'changes') draftRef.current?.focus();
    focusNext.current = null;
  }, [selectedRef]);
  const startRef = useRef<HTMLSelectElement>(null);
  const focusAfter = useRef<HTMLElement | null>(null);
  // Opening a version takes away or disables what was pressed, and the focus with it.
  useEffect(() => {
    if (opening) return;
    if (window.document.activeElement === window.document.body) focusAfter.current?.focus();
    focusAfter.current = null;
  }, [opening, opened]);

  /**
   * Puts the edits on a version read now: the one named, or the newest. When another member added
   * one since the page last read them, the newest opens whatever was chosen, and the page says so:
   * the save's number of versions says "I have seen these", so it is taken only with theirs open.
   */
  const open = async (versionId: string | null) => {
    // A read: a read-only organisation may look at either version.
    if (form.pending || reading) return;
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
      // Also after another version was opened: a lost save can arrive late.
      const left = onVersion(
        fresh.check.checked,
        lost !== null && another ? onFoundSave(fresh.check.checked, edits) : edits,
      );
      if (left !== edits) form.edit(left);
      // It is settled now: the server refuses a save that has not seen every version.
      if (another) setLost(null);
      // The rooms of this version may be others than those the member said yes to.
      const shown = roomsShown({ opened: fresh, edits: left }, accepted.current);
      const returning = roomsReturning(shown, accepted.current);
      if (returning.length > 0) {
        const kept = withoutRooms({ opened: fresh, edits: left }, accepted.current);
        form.edit(kept);
        accepted.current = roomsShown({ opened: fresh, edits: kept }, accepted.current);
        setQuestion({
          open: true,
          rooms: returning,
          shown,
          next: left,
          then: () => undefined,
          cancel: CANCEL_ON_NEWER,
        });
      } else accepted.current = shown;
      setMadeOn((held) => (pending.length === 0 ? null : (held ?? rows)));
      setCarried(new Set(pending));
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

  /** The same, once the member has said that what is being drawn may be lost. */
  const openAsking = (versionId: string | null) => {
    const then = () => void open(versionId);
    if (begun && !form.pending && !reading) setLosing({ does: 'open another version', then });
    else then();
  };

  const save = () => {
    if (!savable || form.locked) return;
    // The map that passed stays in the worker, so what is sent is checked once more, here.
    const sure = checkDraft(opened, pending, uses);
    if (sure.ok) form.submit({ checked: sure.checked, versionsSeen: opened.versionsSeen });
    else setChecked({ of: pending, on: opened, check: sure, news: true });
  };

  return (
    <EditorPage
      title={`Edit places of ${map.name}`}
      back={{ to: mapPage, label: map.name }}
      drafts={[form, unappliedWork(drawingCalled, begun)]}
      status={
        <span role="status" data-testid="places-save-state">
          {lostSave?.reading === true
            ? 'Checking whether the save went through…'
            : lostSave !== null && !dirty
              ? 'Save not confirmed'
              : headerStatusLabel(dirty)}
        </span>
      }
      actions={
        readOnly ? undefined : (
          <Button
            variant="primary"
            busy={form.pending}
            aria-disabled={!savable || undefined}
            onClick={save}
            data-testid="places-save"
          >
            Save as a new draft
          </Button>
        )
      }
    >
      <div
        className="tx-places"
        data-testid="place-editor"
        aria-busy={form.pending || reading || undefined}
      >
        {readOnly && (
          <ReadOnlyNote>You can look at this map’s places. Editors make changes.</ReadOnlyNote>
        )}
        <WriteErrorNotice
          failure={form.failure}
          {...SAVE_WORDS}
          reread={lostSave?.reading === false ? NOT_FOUND_SAVED : SAVE_WORDS.reread}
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
                openAsking(null);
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
        <VersionLimitNotice used={used} />
        <div className="tx-editor">
          <div className="tx-places__column">
            <PlacesCard
              baseId={baseId}
              version={opened.version}
              choices={choices}
              busy={form.pending || reading}
              startRef={startRef}
              onOpen={(versionId) => {
                openAsking(versionId);
              }}
              query={query}
              onQuery={setQuery}
              found={found}
              selectedRef={selectedRef}
              changed={changed}
              onSelect={select}
            />
          </div>

          <div className="tx-places__column">
            <Card as="section" aria-labelledby={`${baseId}-picture`}>
              <CardHeader
                id={`${baseId}-picture`}
                title="Picture"
                size="title"
                actions={
                  readOnly ? undefined : (
                    <span className="tx-cluster tx-places__add">
                      <Button
                        ref={addRef}
                        size="sm"
                        icon={Plus}
                        aria-disabled={locked || drawing !== null || undefined}
                        onClick={() => {
                          setMoveRefused(null);
                          setAreaRef(null);
                          setPlacing(true);
                        }}
                        data-testid="places-add"
                      >
                        Add a place
                      </Button>
                      <Button
                        ref={addRoomRef}
                        size="sm"
                        icon={Plus}
                        aria-disabled={locked || drawing !== null || undefined}
                        onClick={() => {
                          setAreaRef(null);
                          draw(newDrawing(levelRef));
                        }}
                        data-testid="areas-add"
                      >
                        Add a room
                      </Button>
                    </span>
                  )
                }
              />
              <div className="tx-places__fields">
                {levels.length > 1 && (
                  <Field label="Level">
                    {(control) => (
                      <Select
                        {...control}
                        width="md"
                        value={levelRef}
                        disabled={drawing !== null}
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
                <div hidden={drawing !== null}>
                  <AreaInspector
                    opened={opened}
                    edits={edits}
                    areas={areas}
                    canEdit={canRemove}
                    locked={locked}
                    onChange={(ref, to) => {
                      changeRoom(withRoom(opened.check.checked, edits, ref, to));
                    }}
                    outlineRef={outlineRef}
                    onDraw={(ref) => {
                      draw(drawingOf(areas, metres, ref));
                    }}
                    levelRef={levelRef}
                    selectedRef={areaRef}
                    onSelect={setAreaRef}
                  />
                </div>
                {placing && (
                  <AddPlacePanel
                    panelRef={addingRef}
                    start={start}
                    locked={locked}
                    onPut={put}
                    onCancel={() => {
                      setMoveRefused(null);
                      setPlacing(false);
                      addRef.current?.focus();
                    }}
                  />
                )}
                <PlacePicture
                  map={document}
                  areas={areas}
                  levelRef={levelRef}
                  areaRef={areaRef}
                  onMatchStart={() => {
                    setAreaRef(null);
                  }}
                  rows={shown}
                  selectedRef={selectedRef}
                  changed={changed}
                  locked={locked}
                  placing={placing}
                  onPlace={put}
                  drawing={
                    drawing === null
                      ? null
                      : {
                          state: drawing,
                          onChange: (state) => {
                            setDrawn({ on: opened, state });
                          },
                          panel: (held) => (
                            <OutlinePanel
                              key={drawing.ref}
                              drawing={drawing}
                              held={held}
                              name={drawing.isNew ? null : roomCalled(drawing.ref)}
                              opened={opened}
                              edits={edits}
                              areas={areas}
                              metres={metres}
                              locked={locked}
                              onChange={(state) => {
                                setDrawn({ on: opened, state });
                              }}
                              onApply={(next) => {
                                if (locked) return;
                                take(next, () => {
                                  endDrawing(
                                    drawing.isNew
                                      ? 'Added. The room is hidden and has no name. To name it or to show it, choose it under “Inspect rooms”.'
                                      : pendingEdits(opened.check.checked, next).some(
                                            ({ edit, ref }) =>
                                              ref === drawing.ref &&
                                              (edit === 'area_outline' || edit === 'area_add'),
                                          )
                                        ? 'Applied. The new outline is in your draft until you save it.'
                                        : 'Nothing to save: the outline is as in the version you opened.',
                                  );
                                });
                              }}
                              onCancel={() => {
                                const then = () => {
                                  endDrawing(null);
                                };
                                if (losesWork(drawing)) setLosing({ does: 'stop drawing', then });
                                else then();
                              }}
                            />
                          ),
                        }
                  }
                  onSelect={select}
                  onMove={move}
                />
                <p
                  ref={saidRef}
                  tabIndex={-1}
                  role="status"
                  className="tx-small"
                  data-testid="places-move-refused"
                >
                  {moveRefused}
                </p>
              </div>
            </Card>

            <Card as="section" aria-labelledby={`${baseId}-place`}>
              <CardHeader
                id={`${baseId}-place`}
                title={savedRow === null ? 'Place' : add !== null ? 'New place' : savedRow.name}
                size="title"
                description={
                  savedRow === null
                    ? undefined
                    : add !== null
                      ? `${savedRow.level}. Not saved yet.`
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
                  canEdit={canRemove}
                  locked={locked}
                  errors={errors}
                  add={add}
                  nameRef={nameRef}
                  onEdit={edit}
                />
              )}
            </Card>

            <ChangesCard
              baseId={baseId}
              lines={lines}
              replaced={replaced}
              locked={locked}
              draftRef={draftRef}
              waiting={waiting}
              onKeep={(ref) => {
                changeRoom(withRoomAgain(opened.check.checked, edits, ref));
                draftRef.current?.focus();
              }}
              onUndo={undo}
              onUndoAll={() => {
                undo(new Set(edits.map(editKey)));
              }}
            />

            {pending.length > 0 && (
              <ChecksCard
                baseId={baseId}
                check={check}
                checking={!checkedNow}
                slow={slow === pending}
                news={checked?.news === true}
                onCheckAgain={() => {
                  // The button goes with its message.
                  draftRef.current?.focus();
                  setChecked(null);
                  setCheckAgain(checkAgain + 1);
                }}
              />
            )}
          </div>
        </div>
        {/* After the window for a room, which closes first: the focus goes back to its button. */}
        <RoomReturnsDialog
          open={question?.open === true}
          rooms={question?.rooms ?? []}
          cancel={question?.cancel ?? CANCEL_CHANGE}
          returnFocus={() => draftRef.current}
          onClearNames={
            question?.rooms.every(
              ({ name, room }) =>
                name === null || roomFixed(opened.check.checked, room.properties.ref) === null,
            ) === true
              ? () => {
                  const next = withNamesCleared(
                    opened.check.checked,
                    question.next,
                    question.rooms,
                  );
                  answer(next, roomsShown({ opened, edits: next }, question.shown));
                }
              : null
          }
          onConfirm={() => {
            if (question !== null) answer(question.next, question.shown);
          }}
          onCancel={() => {
            if (question !== null) setQuestion({ ...question, open: false });
          }}
        />
      </div>
      <ConfirmDialog
        open={losing !== null}
        // The question of a page that is left with changes (LeaveDialog).
        title={
          losing?.does === 'open another version'
            ? 'Open another version without saving?'
            : 'Stop drawing without saving?'
        }
        confirmLabel="Discard the drawing"
        cancelLabel="Keep drawing"
        tone="danger"
        returnFocus="opener"
        testId="area-losing"
        onConfirm={() => {
          losing?.then();
          setLosing(null);
        }}
        onCancel={() => {
          setLosing(null);
        }}
      >
        <p>
          The changes to <strong className="tx-break">“{drawingCalled}”</strong> are not saved. They
          will be lost if you {losing?.does ?? 'stop drawing'}.
        </p>
      </ConfirmDialog>
    </EditorPage>
  );
}

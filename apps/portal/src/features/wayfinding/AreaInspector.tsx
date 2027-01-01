import { wayfindingRefKey, type WayfindingDrawingEdit } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { countLabel, paginate } from '../../lib/listView.ts';
import {
  AREA_KIND_LABELS,
  AUDIENCE_LABELS,
  outlineFixed,
  roomFixed,
  roomValues,
  roomWaits,
  type OpenedVersion,
  type RoomValues,
} from '../../lib/wayfindingPlaces.ts';
import { ChevronDown, ChevronUp } from '../../ui/icons.ts';
import { Button, Pagination, SearchField } from '../../ui/index.ts';
import { RoomDialog } from './RoomDialog.tsx';

/**
 * The rooms and other areas of the version opened, and those the draft adds, which come first. Their
 * names are that version's, whatever the draft makes of a room; the room chosen says that too, and
 * can be changed and drawn again where the editor may.
 */
export function AreaInspector({
  opened,
  edits,
  areas: allAreas,
  canEdit,
  locked,
  levelRef,
  selectedRef,
  onSelect,
  onChange,
  outlineRef,
  onDraw,
}: {
  readonly opened: OpenedVersion;
  readonly edits: readonly WayfindingDrawingEdit[];
  /** With the outlines of the draft. */
  readonly areas: CheckedWayfindingMap['map']['areas'];
  readonly canEdit: boolean;
  readonly locked: boolean;
  readonly levelRef: string;
  readonly selectedRef: string | null;
  readonly onSelect: (ref: string | null) => void;
  readonly onChange: (ref: string, to: RoomValues) => void;
  /** "Change outline", which takes the focus back once that is done. */
  readonly outlineRef: Ref<HTMLButtonElement>;
  readonly onDraw: (ref: string) => void;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  /** The window for a room's name and audience: how often it was opened, and whether it is. */
  const [changing, setChanging] = useState({ times: 0, open: false });

  // A place on another level or the recovery of a save can change these without either select.
  useLayoutEffect(() => {
    onSelect(null);
    setPage(1);
  }, [levelRef, opened, onSelect]);

  const map = opened.check.checked.map;
  const level =
    map.levels.features.find(({ properties }) => properties.ref === levelRef)?.properties.name ??
    levelRef;
  const areas = useMemo(() => {
    if (!open) return [];
    const saved = map.areas.features;
    return [...allAreas.features.slice(saved.length), ...allAreas.features.slice(0, saved.length)]
      .filter(({ properties }) => properties.level === levelRef)
      .map(({ properties, geometry }) => {
        // A new one is in no version: it has the name the member gave it.
        const its = edits.filter(({ ref }) => ref === properties.ref);
        const named = its.some(({ edit }) => edit === 'area_add')
          ? its.find((edit) => edit.edit === 'area_name')?.to
          : properties.name;
        const name = named ?? 'Unnamed';
        return {
          ...properties,
          name,
          text: `${name} ${properties.ref}`.toLowerCase(),
          corners: geometry.coordinates.reduce((sum, ring) => sum + ring.length - 1, 0),
        };
      });
  }, [map, allAreas, levelRef, open, edits]);
  /** What the draft does with outlines, by room. */
  const drawn = new Map(
    edits.flatMap(({ edit, ref }) =>
      edit === 'area_add' || edit === 'area_outline'
        ? [[wayfindingRefKey(ref), edit === 'area_add' ? 'New' : 'Outline changed'] as const]
        : [],
    ),
  );
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0
      ? areas
      : areas.filter(({ text }) => words.every((word) => text.includes(word)));
  }, [areas, query]);
  const { rows, info } = paginate(matches, page, 50);
  const selected = rows.find(({ ref }) => ref === selectedRef);
  const chosenRef = selected?.ref;
  const { checked } = opened.check;
  const [fixed, noRectangle, now, waits] = useMemo(
    () =>
      chosenRef === undefined
        ? [null, null, null, false]
        : [
            roomFixed(checked, chosenRef),
            outlineFixed(checked, edits, chosenRef),
            roomValues(checked, edits, chosenRef),
            roomWaits(checked, edits, chosenRef),
          ],
    [checked, edits, chosenRef],
  );
  const changePage = (next: number) => {
    onSelect(null);
    setPage(next);
  };
  const close = () => {
    setOpen(false);
    setQuery('');
    changePage(1);
    toggle.current?.focus();
  };

  return (
    <div
      className="tx-places-list"
      onKeyDown={(event) => {
        // Escape in the window for a room closes that window alone.
        if (open && !changing.open && event.key === 'Escape') close();
      }}
    >
      <div>
        <Button
          ref={toggle}
          size="sm"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          trailingIcon={open ? ChevronUp : ChevronDown}
          onClick={() => {
            if (open) close();
            else setOpen(true);
          }}
        >
          Inspect rooms
        </Button>
      </div>
      {open && (
        <section className="tx-stack tx-stack--tight" id={id} aria-labelledby={`${id}-title`}>
          <div>
            <div className="tx-cluster tx-cluster--between">
              <h3 id={`${id}-title`}>Rooms and areas</h3>
              <Button size="sm" variant="ghost" onClick={close}>
                Close
              </Button>
            </div>
            <p className="tx-small tx-muted">
              Names are as in the version you opened, and of a new room as you gave it. Choose a
              room to see what your changes make of it.
            </p>
          </div>
          <div className="tx-cluster tx-cluster--between">
            <SearchField
              className="tx-places-outlines__search"
              name="area-search"
              label="Find a room or area"
              placeholder="Name or reference…"
              value={query}
              onChange={(value) => {
                setQuery(value);
                changePage(1);
              }}
            />
            {info.pageCount > 1 ? (
              <Pagination info={info} onPageChange={changePage} label="Pages of rooms and areas" />
            ) : (
              <p className="tx-small tx-muted" role="status">
                {areas.length === 0
                  ? 'No rooms or areas on this level'
                  : matches.length === 0
                    ? 'No matches'
                    : countLabel(matches.length, 'area')}
              </p>
            )}
          </div>
          {rows.length > 0 && (
            <div className="tx-places-outlines">
              <ul className="tx-places-list__rows" key={rows[0]?.ref}>
                {rows.map(({ ref, name, kind, audience }) => (
                  <li key={ref}>
                    <button
                      ref={ref === selectedRef ? chosen : undefined}
                      type="button"
                      className="tx-places-list__row"
                      aria-pressed={ref === selectedRef}
                      onClick={() => {
                        onSelect(ref);
                      }}
                    >
                      <span>{name}</span>
                      <span className="tx-places-list__meta">
                        {[
                          AREA_KIND_LABELS[kind],
                          level,
                          audience === 'hidden' ? 'Hidden' : null,
                          drawn.get(wayfindingRefKey(ref)),
                          ref,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="tx-cluster tx-cluster--between tx-places-outlines__choice">
                <div role="status">
                  {selected === undefined ? (
                    <p className="tx-muted">
                      Choose a room or area to see its outline on the picture.
                    </p>
                  ) : (
                    <div data-testid="area-details">
                      <strong>{selected.name}</strong>
                      <p>
                        {AREA_KIND_LABELS[selected.kind]}, {level}
                      </p>
                      <p>
                        Reference <span translate="no">{selected.ref}</span>
                      </p>
                      <p>
                        {AUDIENCE_LABELS[selected.audience]} ·{' '}
                        {selected.corners.toLocaleString('en-AU')} corners
                      </p>
                      {waits && (
                        <p data-testid="area-draft">
                          Your change of this room waits. See “Before you save”.
                        </p>
                      )}
                      {!waits &&
                        now !== null &&
                        (now.audience !== selected.audience ||
                          (now.name ?? 'Unnamed') !== selected.name) && (
                          <p data-testid="area-draft">
                            With your changes: {now.name ?? 'Unnamed'},{' '}
                            {AUDIENCE_LABELS[now.audience]}
                          </p>
                        )}
                      {canEdit && fixed !== null && (
                        <p className="tx-small tx-muted" data-testid="area-fixed">
                          {fixed} To change it, change it in the map file, then import the map
                          again.
                        </p>
                      )}
                      {canEdit && fixed === null && noRectangle !== null && (
                        <p className="tx-small tx-muted" data-testid="area-no-rectangle">
                          {noRectangle}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                {selected !== undefined && canEdit && fixed === null && (
                  <Button
                    size="sm"
                    aria-disabled={locked || undefined}
                    onClick={() => {
                      setChanging({ times: changing.times + 1, open: true });
                    }}
                    data-testid="area-change"
                  >
                    Change this room
                  </Button>
                )}
                {selected !== undefined && canEdit && noRectangle === null && (
                  <Button
                    ref={outlineRef}
                    size="sm"
                    aria-disabled={locked || undefined}
                    onClick={() => {
                      onDraw(selected.ref);
                    }}
                    data-testid="area-draw"
                  >
                    Change outline
                  </Button>
                )}
                {selected !== undefined && (
                  <Button
                    size="sm"
                    onClick={() => {
                      chosen.current?.focus();
                      onSelect(null);
                    }}
                  >
                    Clear choice
                  </Button>
                )}
              </div>
            </div>
          )}
        </section>
      )}
      {selected !== undefined && now !== null && (
        <RoomDialog
          key={`${selected.ref}:${String(changing.times)}`}
          open={changing.open}
          title={`Change ${AREA_KIND_LABELS[selected.kind].toLowerCase()} ${selected.name}`}
          room={now}
          onApply={(to) => {
            onChange(selected.ref, to);
          }}
          onClose={() => {
            setChanging({ ...changing, open: false });
          }}
        />
      )}
    </div>
  );
}

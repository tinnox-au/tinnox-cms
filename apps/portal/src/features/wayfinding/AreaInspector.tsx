import type { WayfindingAreaKindV2 } from '@tinnox/contracts';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { countLabel, paginate } from '../../lib/listView.ts';
import { AUDIENCE_LABELS, type OpenedVersion } from '../../lib/wayfindingPlaces.ts';
import { ChevronDown, ChevronUp } from '../../ui/icons.ts';
import { Button, Pagination, SearchField } from '../../ui/index.ts';

const AREA_KIND_LABELS: { readonly [K in WayfindingAreaKindV2]: string } = {
  room: 'Room',
  shop: 'Shop',
  corridor: 'Corridor',
  lobby: 'Lobby',
  toilet: 'Toilet',
  stairs: 'Stairs',
  lift: 'Lift',
  escalator: 'Escalator',
  building: 'Building',
  yard: 'Yard',
  parking: 'Parking',
  other: 'Other',
};

/** Inspect the opened document, even when a pending place edit will rename or hide a room. */
export function AreaInspector({
  opened,
  levelRef,
  selectedRef,
  onSelect,
}: {
  readonly opened: OpenedVersion;
  readonly levelRef: string;
  readonly selectedRef: string | null;
  readonly onSelect: (ref: string | null) => void;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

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
    return map.areas.features
      .filter(({ properties }) => properties.level === levelRef)
      .map(({ properties, geometry }) => {
        const name = properties.name ?? 'Unnamed';
        return {
          ...properties,
          name,
          text: `${name} ${properties.ref}`.toLowerCase(),
          corners: geometry.coordinates.reduce((sum, ring) => sum + ring.length - 1, 0),
        };
      });
  }, [map, levelRef, open]);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0
      ? areas
      : areas.filter(({ text }) => words.every((word) => text.includes(word)));
  }, [areas, query]);
  const { rows, info } = paginate(matches, page, 50);
  const selected = rows.find(({ ref }) => ref === selectedRef);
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
        if (open && event.key === 'Escape') close();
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
              <h3 id={`${id}-title`}>Saved outlines</h3>
              <Button size="sm" variant="ghost" onClick={close}>
                Close
              </Button>
            </div>
            <p className="tx-small tx-muted">
              As in the version you opened. Changes you have not saved are not shown here.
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
                    </div>
                  )}
                </div>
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
    </div>
  );
}

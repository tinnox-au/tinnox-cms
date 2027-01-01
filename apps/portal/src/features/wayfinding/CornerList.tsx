import { useState } from 'react';
import type { Corner } from '../../lib/areaDrawing.ts';
import { paginate } from '../../lib/listView.ts';
import { Pagination } from '../../ui/index.ts';

const PAGE_SIZE = 50;

/**
 * The corners of a free outline, in their order: the keyboard's way to each of them, and the one
 * sure way to one of two that lie on the same spot of the picture. It turns to the page of the corner
 * that was chosen, on the picture too.
 */
export function CornerList({
  corners,
  active,
  said,
  onTake,
}: {
  readonly corners: readonly Corner[];
  readonly active: number;
  readonly said: (corner: Corner) => string;
  readonly onTake: (corner: number) => void;
}) {
  const [turned, setTurned] = useState<{ readonly at: number; readonly page: number } | null>(null);
  if (turned !== null && turned.at !== active) setTurned(null);
  const page = turned?.at === active ? turned.page : Math.floor(active / PAGE_SIZE) + 1;
  const { rows, info } = paginate(corners, page, PAGE_SIZE);
  return (
    <div className="tx-places-list">
      {info.pageCount > 1 && (
        <Pagination
          info={info}
          onPageChange={(next) => {
            setTurned({ at: active, page: next });
          }}
          label="Pages of corners"
        />
      )}
      <ul
        className="tx-places-list__rows tx-places-corners"
        aria-label="Corners"
        key={info.page}
        data-testid="area-corners"
      >
        {rows.map((corner, at) => {
          const n = info.from - 1 + at;
          return (
            <li key={n}>
              <button
                type="button"
                className="tx-places-list__row"
                aria-pressed={n === active}
                // Not the second tap of a double tap on "Change single corners": the list is under it.
                onClick={({ detail }) => {
                  if (detail < 2) onTake(n);
                }}
              >
                <span>{`Corner ${String(n + 1)}`}</span>
                <span className="tx-places-list__meta">{said(corner)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

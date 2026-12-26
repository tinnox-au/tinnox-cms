import { useMemo, useState, type KeyboardEvent } from 'react';
import { levelPicture, pathsNotOffered, type ClosureMap } from '../../lib/wayfindingClosures.ts';
import { Checkbox, Field, SearchField, Select } from '../../ui/index.ts';
import { cx } from '../../ui/cx.ts';
import './wayfinding.css';

export interface ClosurePickerProps {
  readonly map: ClosureMap;
  /** The keys of what is chosen. */
  readonly chosen: ReadonlySet<string>;
  /** What a closure closes already, now or later, by the same keys: said, and still offered. */
  readonly closed: ReadonlyMap<string, 'current' | 'coming'>;
  readonly locked: boolean;
  readonly onToggle: (key: string) => void;
}

const CLOSED_ALREADY = { current: 'Closed now', coming: 'To be closed' } as const;
/** From this many paths on a level, a search narrows the list. */
const SEARCH_FROM = 12;
/** Up to this many places a level's picture writes their names; above, the names would cover it. */
const NAMES_UP_TO = 25;

/**
 * Chooses paths, lifts, stairs and doors of the published map: two lists of names, and a picture
 * of one level on which a press chooses too. The lists hold everything the picture does, so the
 * picture is for the eye and the pointer only (which is told what it is over) and is kept from assistive technology.
 */
export function ClosurePicker({ map, chosen, closed, locked, onToggle }: ClosurePickerProps) {
  const [level, setLevel] = useState(map.levels[0]?.ref ?? '');
  const [query, setQuery] = useState('');
  const picture = useMemo(() => levelPicture(map, level), [map, level]);
  const connectors = map.items.filter((item) => item.layer === 'connector');
  const paths = map.items.filter((item) => item.layer === 'path' && item.levels.includes(level));
  const words = query.trim().toLowerCase();
  const shown = paths.filter((item) => item.name.toLowerCase().includes(words));
  const levelName = map.levels.find((item) => item.ref === level)?.name ?? '';

  const nameOf = new Map(map.items.map((item) => [item.key, item.name]));
  const closedWords = (key: string) => {
    const state = closed.get(key);
    return state === undefined ? undefined : CLOSED_ALREADY[state];
  };
  const title = (key: string) => {
    const words = closedWords(key);
    return `${nameOf.get(key) ?? ''}${words === undefined ? '' : `, ${words.toLowerCase()}`}`;
  };

  // Enter in the search field or on a box would press the dialog's button, which saves once the
  // closure was checked: a member still choosing would close less than they meant.
  const noSubmit = (event: KeyboardEvent) => {
    if (event.key === 'Enter') event.preventDefault();
  };

  const boxes = (items: typeof paths) => (
    <div className="tx-wf-closure-list">
      {items.map((item) => (
        <Checkbox
          key={item.key}
          checked={chosen.has(item.key)}
          disabled={locked}
          onKeyDown={noSubmit}
          label={item.name}
          hint={closedWords(item.key)}
          data-testid={`wayfinding-closure-item-${item.key}`}
          onChange={() => {
            onToggle(item.key);
          }}
        />
      ))}
    </div>
  );
  const press = (key: string) =>
    locked
      ? undefined
      : () => {
          onToggle(key);
        };

  return (
    <>
      {connectors.length > 0 && (
        <fieldset className="tx-wf-closure-group">
          <legend>Lifts, stairs and doors</legend>
          {boxes(connectors)}
        </fieldset>
      )}
      {map.levels.length > 1 && (
        <Field label="Level" hint="The picture and the paths below are of this level.">
          {(control) => (
            <Select
              {...control}
              value={level}
              disabled={locked}
              data-testid="wayfinding-closure-level"
              onChange={(event) => {
                setLevel(event.target.value);
                setQuery('');
              }}
            >
              {map.levels.map((item) => (
                <option key={item.ref} value={item.ref}>
                  {item.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <svg
        className="tx-wf-closure-picture"
        viewBox={`0 0 ${String(picture.width)} ${String(picture.height)}`}
        aria-hidden="true"
        focusable="false"
        data-testid="wayfinding-closure-picture"
      >
        {picture.floor.map((d) => (
          <path key={d} className="tx-wf-closure-picture__floor" d={d} />
        ))}
        {picture.rooms.map((d, index) => (
          <path key={`${String(index)}${d}`} className="tx-wf-closure-picture__room" d={d} />
        ))}
        {picture.paths.map(({ key, d }, index) => (
          <g
            key={key ?? `none-${String(index)}`}
            className={cx(
              'tx-wf-closure-picture__path',
              key === null && 'tx-wf-closure-picture__path--fixed',
              key !== null && closed.has(key) && 'tx-wf-closure-picture__path--closed',
              key !== null && chosen.has(key) && 'tx-wf-closure-picture__path--chosen',
            )}
            onClick={key === null ? undefined : press(key)}
          >
            {key !== null && <title>{title(key)}</title>}
            <path d={d} />
            {key !== null && <path className="tx-wf-closure-picture__reach" d={d} />}
          </g>
        ))}
        {picture.places.map(({ name, x, y }, index) => (
          <g key={`${String(index)}${name}`} className="tx-wf-closure-picture__place">
            <circle cx={x} cy={y} r={3} />
            {picture.places.length <= NAMES_UP_TO && (
              <text x={x} y={y - 7} textAnchor="middle">
                {name}
              </text>
            )}
          </g>
        ))}
        {picture.connectors.map(({ key, x, y }) => (
          <rect
            key={key}
            className={cx(
              'tx-wf-closure-picture__connector',
              closed.has(key) && 'tx-wf-closure-picture__connector--closed',
              chosen.has(key) && 'tx-wf-closure-picture__connector--chosen',
            )}
            x={x - 7}
            y={y - 7}
            width={14}
            height={14}
            rx={3}
            onClick={press(key)}
          >
            <title>{title(key)}</title>
          </rect>
        ))}
      </svg>
      {paths.length > 0 && (
        <fieldset className="tx-wf-closure-group">
          <legend>Paths on {levelName}</legend>
          {paths.length >= SEARCH_FROM && (
            <SearchField
              label="Search paths"
              value={query}
              disabled={locked}
              onKeyDown={noSubmit}
              onChange={setQuery}
              data-testid="wayfinding-closure-search"
            />
          )}
          {shown.length === 0 ? <p className="tx-muted">No path matches.</p> : boxes(shown)}
        </fieldset>
      )}
      {map.unnamedPaths > 0 && (
        <p className="tx-muted" data-testid="wayfinding-closure-unnamed">
          {pathsNotOffered(map.unnamedPaths)}
        </p>
      )}
    </>
  );
}

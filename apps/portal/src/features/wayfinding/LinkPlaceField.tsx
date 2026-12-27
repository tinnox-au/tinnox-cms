import { useState } from 'react';
import { matchesSearch } from '../../lib/listView.ts';
import type { PublicPlace } from '../../lib/wayfinding.ts';
import { Field, SearchField, Select } from '../../ui/index.ts';
import './wayfinding.css';

export interface LinkPlaceFieldProps {
  readonly label: string;
  readonly hint: string;
  /** The choice of no place, in words. */
  readonly none: string;
  /** The name of the search: "Search places to go to". */
  readonly searchLabel: string;
  readonly places: readonly PublicPlace[];
  /** What a place is called in the list: two are never called the same. */
  readonly nameOf: (place: PublicPlace) => string;
  /** The reference of the chosen place; '' for none. */
  readonly value: string;
  readonly onChange: (ref: string) => void;
  readonly testId: string;
}

/** From this many places, a search narrows the list. */
const SEARCH_FROM = 12;

/**
 * Chooses one of the places visitors see: the house select, which a search narrows on a map with
 * many. The chosen place stays on offer whatever is searched.
 */
export function LinkPlaceField({
  label,
  hint,
  none,
  searchLabel,
  places,
  nameOf,
  value,
  onChange,
  testId,
}: LinkPlaceFieldProps) {
  const [query, setQuery] = useState('');
  const found = places.filter((place) =>
    matchesSearch([place.name, place.code, place.level], query),
  );
  const chosen = places.find((place) => place.ref === value);
  const listed = chosen === undefined || found.includes(chosen) ? found : [...found, chosen];

  return (
    <Field label={label} hint={hint} optional>
      {(control) => (
        <>
          {places.length >= SEARCH_FROM && (
            <>
              <SearchField
                className="tx-wf-code__search"
                label={searchLabel}
                placeholder="Name, code or level"
                value={query}
                onChange={setQuery}
              />
              <p className="tx-wf-code__found tx-small tx-muted" role="status">
                {query.trim() === ''
                  ? ''
                  : found.length === 0
                    ? 'No place matches'
                    : found.length === 1
                      ? '1 place matches'
                      : `${String(found.length)} places match`}
              </p>
            </>
          )}
          <Select
            {...control}
            value={value}
            data-testid={testId}
            onChange={(event) => {
              onChange(event.target.value);
            }}
          >
            <option value="">{none}</option>
            {listed.map((place) => (
              <option key={place.ref} value={place.ref}>
                {nameOf(place)}
              </option>
            ))}
          </Select>
        </>
      )}
    </Field>
  );
}

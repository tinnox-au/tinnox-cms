import { wayfindingRefKey } from '@tinnox/contracts';
import { categoryGroups, searchPlaces, SEARCH_LIMIT, type PlaceEntry } from '../core/places.ts';
import { el } from './dom.ts';

// A place picker: a search box, its results, and the places by category. Everything is a real
// button, list or details element, so it works with a keyboard and a screen reader and with no
// map. Names and codes are set as text only.

export interface PlacePickerOptions {
  /** Prefix of the element ids of this picker, so each label points at its own input. */
  readonly id: string;
  readonly heading: string;
  readonly places: readonly PlaceEntry[];
  /** Called with the place's reference when one is chosen. */
  readonly onChoose: (ref: string) => void;
  /** An extra first choice, such as the phone's position, with a line of explanation. */
  readonly extra?: {
    readonly label: string;
    readonly note: string;
    readonly onChoose: () => void;
  };
}

export interface PlacePicker {
  readonly element: HTMLElement;
  /**
   * What is chosen now: `chosenRef` a place's reference, or `extraChosen` when the extra choice
   * is; `chosenName` how the line "Chosen" names it (null for nothing).
   */
  update(state: {
    readonly chosenRef: string | null;
    readonly extraChosen: boolean;
    readonly chosenName: string | null;
  }): void;
}

function placeButton(place: PlaceEntry, onChoose: (ref: string) => void): HTMLLIElement {
  const meta = [place.levelLabel, place.code].filter((part): part is string => part !== null);
  const button = el('button', { className: 'place' }, [
    el('span', { className: 'place-name', text: place.name }),
    el('span', { className: 'place-meta', text: meta.join(' · ') }),
  ]);
  button.type = 'button';
  button.dataset['ref'] = place.ref;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => onChoose(place.ref));
  return el('li', {}, [button]);
}

export function placePicker(options: PlacePickerOptions): PlacePicker {
  const { id, places, onChoose } = options;
  let chosenKey: string | null = null;

  const heading = el('h2', { className: 'picker-heading', text: options.heading });
  const chosen = el('p', { className: 'picker-chosen' });

  const mark = () => {
    for (const button of root.querySelectorAll<HTMLButtonElement>('button.place')) {
      const ref = button.dataset['ref'];
      button.setAttribute(
        'aria-pressed',
        String(ref !== undefined && chosenKey !== null && wayfindingRefKey(ref) === chosenKey),
      );
    }
  };

  const choose = (ref: string) => {
    onChoose(ref);
  };

  let extraButton: HTMLButtonElement | null = null;
  const extra = options.extra;
  const extraBlock: Node[] = [];
  if (extra !== undefined) {
    extraButton = el('button', { className: 'place place--extra', text: extra.label });
    extraButton.type = 'button';
    extraButton.setAttribute('aria-pressed', 'false');
    extraButton.addEventListener('click', extra.onChoose);
    extraBlock.push(extraButton, el('p', { className: 'picker-note', text: extra.note }));
  }

  const input = el('input', { className: 'picker-search' });
  input.id = `${id}-search`;
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'search';
  const label = el('label', { className: 'picker-label', text: 'Search by name or code' });
  label.htmlFor = input.id;
  const count = el('p', { className: 'picker-count' });
  count.setAttribute('role', 'status');
  const results = el('ul', { className: 'place-list' });

  const showResults = () => {
    const query = input.value;
    const { matches, total } = searchPlaces(places, query);
    results.replaceChildren(...matches.map((place) => placeButton(place, choose)));
    if (query.trim() === '') count.textContent = '';
    else if (total === 0)
      count.textContent = 'No place matches that. Check the spelling, or browse below.';
    else if (total > matches.length) {
      count.textContent = `${total} places match. Showing the first ${SEARCH_LIMIT}: type more to narrow them down.`;
    } else count.textContent = `${total} place${total === 1 ? '' : 's'} found.`;
    mark();
  };
  input.addEventListener('input', showResults);

  const browse = el('h3', { className: 'picker-subheading', text: 'Or browse by type' });
  const categories = el(
    'div',
    { className: 'category-list' },
    categoryGroups(places).map((group) => {
      const list = el('ul', { className: 'place-list' });
      const details = el('details', { className: 'category' }, [
        el('summary', { text: `${group.heading} (${group.places.length})` }),
        list,
      ]);
      // The list is built when the group is first opened: a large map has hundreds of places.
      details.addEventListener('toggle', () => {
        if (details.open && list.childElementCount === 0) {
          list.replaceChildren(...group.places.map((place) => placeButton(place, choose)));
          mark();
        }
      });
      return details;
    }),
  );

  const root = el('section', { className: 'picker' }, [
    heading,
    chosen,
    ...extraBlock,
    label,
    input,
    count,
    results,
    browse,
    categories,
  ]);
  root.setAttribute('aria-labelledby', `${id}-heading`);
  heading.id = `${id}-heading`;

  return {
    element: root,
    update(state) {
      chosenKey = state.chosenRef === null ? null : wayfindingRefKey(state.chosenRef);
      chosen.replaceChildren(
        ...(state.chosenName === null
          ? [document.createTextNode('Not chosen yet.')]
          : [
              document.createTextNode('Chosen: '),
              el('span', { className: 'name', text: state.chosenName }),
            ]),
      );
      extraButton?.setAttribute('aria-pressed', String(state.extraChosen));
      mark();
    },
  };
}

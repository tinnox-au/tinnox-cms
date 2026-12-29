import {
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_NOTE,
  WAYFINDING_NEAREST_KINDS,
  WAYFINDING_NEAREST_WORDS,
  wayfindingRefKey,
  type WayfindingCategoryV2,
  type WayfindingNearestKind,
} from '@tinnox/contracts';
import { WAYFINDING_SEARCH_LIMIT, wayfindingPlaceSearch } from '@tinnox/domain';
import { CATEGORY_COLOURS } from '../core/categories.ts';
import {
  categoryChoices,
  categoryGroups,
  placeDetail,
  type CategoryGroup,
  type PlaceEntry,
} from '../core/places.ts';
import { el } from './dom.ts';
import { icon } from './icons.ts';

// A place picker: a search box and its results, the categories of the map's look (plan 5.2.1)
// as buttons with their colour, and the places by type. Everything is a real button, list or
// details element, so it works with a keyboard and a screen reader and with no map. Names and
// codes are set as text only.

export interface PlacePickerOptions {
  /** Prefix of the element ids of this picker, so each label points at its own input. */
  readonly id: string;
  readonly heading: string;
  readonly places: readonly PlaceEntry[];
  /** The places in the lists by category and type, where the search and the emergency part have more. */
  readonly listed?: readonly PlaceEntry[];
  /** Called with the place's reference when one is chosen. */
  readonly onChoose: (ref: string) => void;
  /** An extra first choice, such as the phone's position, with a line of explanation. */
  readonly extra?: {
    readonly label: string;
    readonly note: string;
    readonly onChoose: () => void;
  };
  /**
   * Called when the person asks for the nearest place of a kind. With it, the emergency places
   * have a part of their own above the rest, on a map that has any.
   */
  readonly onNearest?: (kind: WayfindingNearestKind) => void;
  /** Called when the person closes the picker without choosing; no close button without it. */
  readonly onClose?: () => void;
}

/** As many emergency places as are listed without a press. */
const FEW_PLACES = 4;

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
  /** Whether the close button is offered (there is something to go back to). */
  setClosable(closable: boolean): void;
  /** Moves the focus to the search box, optionally starting a fresh search. */
  focus(clearSearch?: boolean): void;
}

function placeButton(place: PlaceEntry, onChoose: (ref: string) => void): HTMLLIElement {
  const button = el('button', { className: 'place' }, [
    el('span', { className: 'place-name', text: place.name }),
    el('span', { className: 'place-meta', text: placeDetail(place) }),
  ]);
  button.type = 'button';
  button.dataset['ref'] = place.ref;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => onChoose(place.ref));
  return el('li', {}, [button]);
}

/**
 * A swatch in the category's colour, light and dark, through CSSOM custom properties (the content
 * policy refuses a style attribute; it allows the object model). The stylesheet picks the one for
 * the palette in use, so the colours stay in the one table of categories.ts.
 */
export function swatch(category: WayfindingCategoryV2): HTMLSpanElement {
  const node = el('span', { className: 'swatch' });
  node.setAttribute('aria-hidden', 'true');
  node.style.setProperty('--swatch-light', CATEGORY_COLOURS.light[category].fill);
  node.style.setProperty('--swatch-dark', CATEGORY_COLOURS.dark[category].fill);
  return node;
}

export function placePicker(options: PlacePickerOptions): PlacePicker {
  const { id, places, listed = places, onChoose } = options;
  let chosenKey: string | null = null;

  const heading = el('h2', { className: 'picker-heading', text: options.heading });
  heading.id = `${id}-heading`;
  const close = el('button', { className: 'picker-close' }, [
    icon('close'),
    el('span', { text: 'Close' }),
  ]);
  close.type = 'button';
  close.hidden = true;
  if (options.onClose !== undefined) close.addEventListener('click', options.onClose);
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
  // An iPhone would change a shop's name or a room's code as it is typed.
  input.setAttribute('autocorrect', 'off');
  input.enterKeyHint = 'search';
  const label = el('label', { className: 'search-label', text: 'Search by name or code' });
  label.htmlFor = input.id;
  const searchField = el('div', { className: 'search-field' }, [
    icon('search', 'icon search-icon'),
    input,
  ]);
  const count = el('p', { className: 'picker-count' });
  count.setAttribute('role', 'status');
  const results = el('ul', { className: 'place-list' });
  // A category's places go under the buttons, so choosing one moves none of them.
  const categoryResults = el('ul', { className: 'place-list' });

  // The categories of the map's look, as buttons; none for a map that has none.
  const choices = categoryChoices(listed);
  let chosenCategory: WayfindingCategoryV2 | null = null;
  const categoryButtons = new Map<WayfindingCategoryV2, HTMLButtonElement>();
  const categoryHeading = el('h3', { className: 'picker-subheading', text: 'Categories' });
  categoryHeading.id = `${id}-categories`;
  const categoryGrid = el(
    'div',
    { className: 'category-grid' },
    choices.map((choice) => {
      const button = el('button', { className: 'category-button' }, [
        swatch(choice.category),
        el('span', { text: choice.name }),
      ]);
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        showCategory(chosenCategory === choice.category ? null : choice.category);
      });
      categoryButtons.set(choice.category, button);
      return button;
    }),
  );
  categoryGrid.setAttribute('role', 'group');
  const categoryCount = el('p', { className: 'picker-count' });
  categoryCount.setAttribute('role', 'status');
  categoryGrid.setAttribute('aria-labelledby', categoryHeading.id);

  const showCategory = (category: WayfindingCategoryV2 | null) => {
    chosenCategory = category;
    for (const [key, button] of categoryButtons) {
      button.setAttribute('aria-pressed', String(key === category));
    }
    const choice = choices.find((entry) => entry.category === category);
    if (choice === undefined) {
      categoryResults.replaceChildren();
      categoryCount.textContent = '';
      return;
    }
    if (input.value !== '') {
      input.value = '';
      results.replaceChildren();
      count.textContent = '';
    }
    categoryResults.replaceChildren(...choice.places.map((place) => placeButton(place, onChoose)));
    const n = choice.places.length;
    categoryCount.textContent = `${n} place${n === 1 ? '' : 's'} in ${choice.name}.`;
    mark();
  };

  const search = wayfindingPlaceSearch(places);
  const showResults = () => {
    const query = input.value;
    if (chosenCategory !== null) showCategory(null);
    const { matches, total } = search(query);
    results.replaceChildren(...matches.map((place) => placeButton(place, onChoose)));
    if (query.trim() === '') count.textContent = '';
    else if (total === 0)
      count.textContent = 'No place matches that. Check the spelling, or browse below.';
    else if (total > matches.length) {
      count.textContent = `${total} places match. Showing the first ${WAYFINDING_SEARCH_LIMIT}: type more to narrow them down.`;
    } else count.textContent = `${total} place${total === 1 ? '' : 's'} found.`;
    mark();
  };
  input.addEventListener('input', showResults);

  const browse = el('h3', {
    className: 'picker-subheading',
    text: choices.length > 0 ? 'More places' : 'Or browse by type',
  });
  const groupList = (group: CategoryGroup): HTMLDetailsElement => {
    const list = el('ul', { className: 'place-list' });
    const details = el('details', { className: 'category' }, [
      el('summary', { text: `${group.heading} (${group.places.length})` }),
      list,
    ]);
    // The list is built when the group is first opened: a large map has hundreds of places.
    details.addEventListener('toggle', () => {
      if (details.open && list.childElementCount === 0) {
        list.replaceChildren(...group.places.map((place) => placeButton(place, onChoose)));
        mark();
      }
    });
    return details;
  };
  // The emergency places, before every other group; in a part of their own with `onNearest`.
  const { onNearest } = options;
  const emergency =
    onNearest === undefined
      ? undefined
      : categoryGroups(places).find((group) => group.id === 'emergency');
  const emergencyBlock: Node[] = [];
  if (emergency !== undefined && onNearest !== undefined) {
    const title = el('h3', { className: 'picker-subheading', text: WAYFINDING_EMERGENCY_HEADING });
    title.id = `${id}-emergency`;
    const nearest = WAYFINDING_NEAREST_KINDS.filter((kind) =>
      emergency.places.some((place) => place.kind === kind),
    ).map((kind) => {
      const button = el('button', {
        className: 'place place--emergency',
        text: WAYFINDING_NEAREST_WORDS[kind].ask,
      });
      button.type = 'button';
      button.dataset['nearest'] = kind;
      button.addEventListener('click', () => onNearest(kind));
      return button;
    });
    const all = groupList({ ...emergency, heading: 'On this map' });
    // A few are listed at once; a campus may have hundreds.
    all.open = emergency.places.length <= FEW_PLACES;
    const block = el('section', { className: 'emergency' }, [
      title,
      ...(nearest.length === 0 ? [] : [el('div', { className: 'emergency-nearest' }, nearest)]),
      el('p', { className: 'emergency-note', text: WAYFINDING_EMERGENCY_NOTE }),
      all,
    ]);
    block.setAttribute('aria-labelledby', title.id);
    emergencyBlock.push(block);
  }
  const groups = el(
    'div',
    { className: 'category-list' },
    categoryGroups(listed)
      .filter((group) => group.id !== emergency?.id)
      .map(groupList),
  );

  const root = el('section', { className: 'picker' }, [
    // First: on a small phone the first of its buttons is in sight when the page opens.
    ...emergencyBlock,
    el('div', { className: 'picker-head' }, [heading, close]),
    chosen,
    ...extraBlock,
    label,
    searchField,
    count,
    results,
    ...(choices.length > 0 ? [categoryHeading, categoryGrid, categoryCount, categoryResults] : []),
    browse,
    groups,
  ]);
  root.setAttribute('aria-labelledby', heading.id);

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
    setClosable(closable) {
      close.hidden = !closable || options.onClose === undefined;
    },
    focus(clearSearch = false) {
      if (clearSearch) {
        input.value = '';
        showResults();
      }
      input.focus();
    },
  };
}

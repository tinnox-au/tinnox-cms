import {
  WAYFINDING_EMERGENCY_CALL,
  WAYFINDING_EMERGENCY_HEADING,
  WAYFINDING_EMERGENCY_HEADING_SHORT,
  WAYFINDING_EMERGENCY_NOTE,
  WAYFINDING_NEAREST_WORDS,
  wayfindingEmergencyLabel,
  type WayfindingKioskFindView,
  type WayfindingKioskGroup,
} from '@tinnox/contracts';
import { div, setStyles, svg, type Styles } from './dom.ts';
import {
  CONTROL,
  mapText,
  NBSP,
  ONE_LINE,
  span,
  TWO_LINES,
  type KioskControls,
} from './wayfinding-kiosk-controls.ts';
import { KIOSK, KIOSK_LINE, type KioskLayout } from './wayfinding-kiosk-layout.ts';
import {
  CATEGORY_FILLS,
  CATEGORY_NAMES,
  COLOURS,
  emergencyPlace,
  KIND_NAMES,
  lookup,
  NAME_MAX,
  OTHER_FILL,
  OTHER_NAME,
  symbolMark,
} from './wayfinding-look.ts';

// The controls of Find (CMS-118; docs/wayfinding-kiosk-design.md section 4): the letters, the list
// with its pages, and the keys.

const groupName = (group: WayfindingKioskGroup): string =>
  group.by === 'category'
    ? lookup(CATEGORY_NAMES, group.category, OTHER_NAME)
    : group.by === 'kind'
      ? lookup(KIND_NAMES, group.kind, OTHER_NAME)
      : WAYFINDING_EMERGENCY_HEADING;

function kindMark(ui: KioskControls, kind: string): SVGSVGElement {
  const mark = symbolMark(kind, 12 * ui.pxPerMm);
  setStyles(mark, { flex: 'none' });
  return mark;
}

/** A group's swatch or symbol, never without its name beside it. */
function groupMark(ui: KioskControls, group: WayfindingKioskGroup): HTMLElement | SVGSVGElement {
  // The emergency places' is a white cross on green, the usual sign for first aid.
  if (group.by === 'emergency') return kindMark(ui, 'first_aid');
  if (group.by === 'kind') return kindMark(ui, group.kind);
  return div({
    flex: 'none',
    'box-sizing': 'border-box',
    width: ui.mm(12),
    height: ui.mm(12),
    border: `${ui.mm(0.5)} solid ${CONTROL.ink}`,
    'background-color': lookup(CATEGORY_FILLS, group.category, OTHER_FILL),
  });
}

/** What stands in the box: the typed letters, the open group, or the hint. */
function typedBox(ui: KioskControls, find: WayfindingKioskFindView): HTMLElement {
  const { mm, fitted } = ui;
  const box = div({
    display: 'flex',
    flex: '1',
    'min-width': '0',
    'align-items': 'center',
    gap: mm(2),
    overflow: 'hidden',
    'box-sizing': 'border-box',
    'border-bottom': `${mm(0.7)} solid ${COLOURS.panelInk}`,
  });
  box.dataset['kiosk'] = 'typed';
  const group = find.list.of === 'places' ? find.list.group : null;
  if (find.typed === '' && group !== null) {
    box.append(
      groupMark(ui, group),
      fitted(
        span(groupName(group), { 'font-weight': '700', ...ONE_LINE }),
        undefined,
        group.by === 'emergency' ? WAYFINDING_EMERGENCY_HEADING_SHORT : null,
      ),
    );
    return box;
  }
  const caret = div({
    flex: 'none',
    width: mm(0.7),
    height: mm(10),
    'background-color': COLOURS.panelInk,
  });
  if (find.typed === '') {
    box.append(caret, span('Type a name or number', ONE_LINE));
    return box;
  }
  // Longer than the box, the last letters show: the free space is after the caret, and with
  // none left the letters run out at the start.
  setStyles(box, { 'justify-content': 'flex-end' });
  setStyles(caret, { 'margin-right': 'auto' });
  box.append(span(find.typed, { flex: 'none', 'white-space': 'pre', 'font-weight': '700' }), caret);
  return box;
}

/** The rows of the list in order, a sentence of ours among them where there is one. */
function listItems(ui: KioskControls, find: WayfindingKioskFindView): (() => HTMLElement)[] {
  const { mm, control, fitted } = ui;
  const { list } = find;
  const place: Styles = {
    'box-sizing': 'border-box',
    width: '100%',
    height: '100%',
    'min-width': '0',
    display: 'flex',
    'align-items': 'center',
    gap: mm(3),
    'text-align': 'start',
  };
  const notice = (words: string) => () => {
    const el = div({ ...place, 'font-weight': '700', padding: `0 ${mm(1)}` }, words);
    el.dataset['kiosk'] = 'notice';
    return el;
  };
  const items: (() => HTMLElement)[] = [];
  if (find.full && !(list.of === 'groups' && list.noMatch))
    items.push(notice('That is as long as a name gets here.'));
  if (list.of === 'groups') {
    // Said alone, though the box may be full as well: more letters would not find it.
    if (list.noMatch) items.push(notice('No place matches. Pick a group below.'));
    for (const { kind, action, unsure } of list.nearest ?? []) {
      const words = WAYFINDING_NEAREST_WORDS[kind];
      const none = unsure === true ? words.unsure : words.none;
      items.push(() =>
        control(`nearest-${kind}`, action, place, [
          kindMark(ui, kind),
          span(action === null ? none : words.ask, { ...TWO_LINES, flex: '1' }),
        ]),
      );
    }
    if (list.nearest !== undefined) items.push(notice(WAYFINDING_EMERGENCY_CALL));
    list.rows.forEach(({ group, count, action }, index) => {
      items.push(() =>
        control(`row-${String(index)}`, action, place, [
          groupMark(ui, group),
          fitted(span(groupName(group), { ...TWO_LINES, flex: '1' })),
          span(`${String(count)}${NBSP}${count === 1 ? 'place' : 'places'}`, {
            flex: 'none',
            'font-weight': '400',
          }),
        ]),
      );
    });
  } else {
    if (list.group?.by === 'emergency') items.push(notice(WAYFINDING_EMERGENCY_NOTE));
    list.rows.forEach(({ name, level, landmark, action }, index) => {
      items.push(() => {
        const text = div({ 'min-width': '0', width: '100%' });
        const sign = emergencyPlace(find.map, action.ref);
        const what = sign === undefined ? null : wayfindingEmergencyLabel(sign);
        const where = fitted(
          mapText(level, NAME_MAX, { ...ONE_LINE, display: 'block', 'font-weight': '400' }),
        );
        text.append(fitted(mapText(name, NAME_MAX, { ...ONE_LINE, display: 'block' })));
        if (sign === undefined && landmark !== undefined) {
          // Keep the level whole. If there isn't room for a few letters and the ellipsis,
          // the entire hint wraps below the one visible line, including “near”.
          const line = div({
            display: 'flex',
            'flex-wrap': 'wrap',
            'max-height': `${String(KIOSK_LINE)}em`,
            'white-space': 'pre',
            'font-weight': '400',
            overflow: 'hidden',
          });
          setStyles(where, { flex: 'none', 'max-width': '100%' });
          const hint = div({ display: 'flex', flex: '1 0 auto' });
          hint.append(
            span(' · near ', { flex: 'none' }),
            fitted(mapText(landmark, NAME_MAX, { ...ONE_LINE, width: '4em', flex: 'auto' })),
          );
          line.append(where, hint);
          text.append(line);
        } else if (what === null) text.append(where);
        else {
          // What it is, then its level: only the level's name gives way.
          const line = div({ display: 'flex', 'white-space': 'pre', 'font-weight': '400' });
          line.append(span(`${what} · `, { flex: 'none' }), where);
          text.append(line);
        }
        return control(
          `row-${String(index)}`,
          action,
          place,
          sign === undefined ? [text] : [kindMark(ui, sign.kind), text],
        );
      });
    });
    if (list.more && !find.full) items.push(notice('Keep typing to see fewer places.'));
  }
  if (items.length === 0) items.push(notice('No places are listed.'));
  return items;
}

/** The typed letters and the controls beside them. */
function topRow(ui: KioskControls, find: WayfindingKioskFindView, height: number): HTMLElement {
  const { mm, control } = ui;
  const top = div({
    display: 'flex',
    flex: 'none',
    height: mm(height),
    gap: mm(KIOSK.gap),
  });
  top.append(typedBox(ui, find));
  if (find.clear !== null) {
    top.append(control('clear', find.clear, { flex: 'none' }, ['Clear']));
  }
  if (find.allGroups !== null) {
    top.append(control('all-groups', find.allGroups, { flex: 'none' }, ['All groups']));
  }
  top.append(ui.done(find.done, height));
  return top;
}

/** The page of the list that is showing, and its paging. */
function listPage(
  ui: KioskControls,
  find: WayfindingKioskFindView,
  { sizes, columns }: KioskLayout,
): HTMLElement[] {
  const { mm, control } = ui;
  const items = listItems(ui, find);
  const perPage = KIOSK.rows * columns;
  const pages = Math.ceil(items.length / perPage);
  const page = Math.min(find.listPage.page, pages - 1);
  const list = div({
    display: 'grid',
    flex: 'none',
    'grid-auto-flow': 'column',
    'grid-template-rows': `repeat(${String(KIOSK.rows)}, ${mm(KIOSK.row)})`,
    'grid-template-columns': `repeat(${String(columns)}, minmax(0, 1fr))`,
    gap: mm(KIOSK.gap),
  });
  list.dataset['kiosk'] = 'list';
  list.append(...items.slice(page * perPage, (page + 1) * perPage).map((item) => item()));
  const { previous, next } = find.listPage;
  const paging = ui.pagingRow(
    previous === null || page === 0
      ? null
      : control('list-previous', previous, { flex: 'none' }, ['Previous']),
    pages > 1 ? `${String(page + 1)} of ${String(pages)}` : '',
    next === null || page === pages - 1
      ? null
      : control('list-next', next, { flex: 'none' }, ['More']),
    sizes.control,
  );
  return [list, paging];
}

/** The keys, `side` wide and tall, in rows; the last has the space and "Delete". */
function keyboard(ui: KioskControls, find: WayfindingKioskFindView, side: number): HTMLElement {
  const { mm, control } = ui;
  const keys = div({ display: 'flex', 'flex-direction': 'column', gap: mm(KIOSK.gap) });
  keys.dataset['kiosk'] = 'keys';
  const across = 10 * side + 9 * KIOSK.gap;
  find.keys.forEach((row, index) => {
    const el = div({ display: 'flex', 'justify-content': 'center', gap: mm(KIOSK.gap) });
    const last = index === find.keys.length - 1;
    // As wide as the row of ten, or as "Delete" needs beside a space that is a key's width.
    if (last) {
      setStyles(el, { width: 'max-content', 'min-width': mm(across), 'align-self': 'center' });
    }
    const shape: Styles = {
      flex: 'none',
      width: mm(side),
      height: mm(side),
      padding: '0',
    };
    for (const { key: letter, action } of row) {
      if (letter === ' ') {
        const space = control(
          'key-space',
          action,
          { ...shape, flex: '1', width: 'auto', 'min-width': mm(side) },
          [spaceSign(ui)],
        );
        space.setAttribute('aria-label', 'Space');
        el.append(space);
      } else {
        el.append(control(`key-${letter}`, action, shape, [letter]));
      }
    }
    if (last) {
      el.append(
        control(
          'delete',
          find.delete,
          { ...shape, width: 'auto', padding: `0 ${mm(0.5)}`, 'font-weight': '400' },
          ['Delete'],
        ),
      );
    }
    keys.append(el);
  });
  return keys;
}

/** The space's sign, drawn: a shape, so that it needs no letter the device's fonts may lack. */
function spaceSign({ mm }: KioskControls): SVGSVGElement {
  const sign = svg('svg', { viewBox: '0 0 10 4', 'aria-hidden': 'true' });
  setStyles(sign, { width: mm(9), height: mm(3.6), display: 'block', margin: '0 auto' });
  sign.append(
    svg('path', {
      d: 'M0.6 0V3.2H9.4V0',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.2',
    }),
  );
  return sign;
}

export const findControls = (
  ui: KioskControls,
  find: WayfindingKioskFindView,
  layout: KioskLayout,
): HTMLElement[] => [
  topRow(ui, find, layout.sizes.control),
  ...listPage(ui, find, layout),
  keyboard(ui, find, layout.sizes.key),
];

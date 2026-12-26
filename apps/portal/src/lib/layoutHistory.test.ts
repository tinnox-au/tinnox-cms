import { describe, expect, it } from 'vitest';
import {
  closed,
  EMPTY_HISTORY,
  recorded,
  redone,
  undone,
  withoutLast,
  type History,
} from './layoutHistory.ts';

const EMPTY: History<string> = EMPTY_HISTORY;

describe('layout history', () => {
  it('folds the changes of one open group into one step, and starts a new one once closed', () => {
    let history = recorded(EMPTY, '1', 'Left edge changed', 'zone-0-left');
    history = recorded(history, '12', 'Left edge changed', 'zone-0-left');
    expect(history.past).toEqual([{ before: '1', label: 'Left edge changed' }]);

    history = recorded(closed(history), '123', 'Left edge changed', 'zone-0-left');
    expect(history.past.map((step) => step.before)).toEqual(['1', '123']);
  });

  it('drops a step whose changes came back to where they began', () => {
    let history = recorded(EMPTY, '1', 'Zone split', null);
    history = recorded(history, '2', 'Zone 2 resized', 'run');
    expect(withoutLast(history)).toEqual({
      past: [{ before: '1', label: 'Zone split' }],
      future: [],
      open: null,
    });
  });

  it('another group, or an action without one, starts a new step without closing', () => {
    let history = recorded(EMPTY, '1', 'Left edge changed', 'zone-0-left');
    history = recorded(history, '2', 'Top edge changed', 'zone-0-top');
    history = recorded(history, '3', 'Zone split', null);
    history = recorded(history, '4', 'Top edge changed', 'zone-0-top');
    expect(history.past.map((step) => step.before)).toEqual(['1', '2', '3', '4']);
  });

  it('type, undo, type in the same group: the second typing is its own step', () => {
    const typed = recorded(EMPTY, '1', 'Left edge changed', 'zone-0-left');
    const back = undone(typed, '12')!;
    expect(back.value).toBe('1');

    const again = recorded(back.history, '1', 'Left edge changed', 'zone-0-left');
    expect(again).toEqual({
      past: [{ before: '1', label: 'Left edge changed' }],
      future: [],
      open: 'zone-0-left',
    });
  });

  it('a new step drops the future, also inside an open group', () => {
    const step = { before: 'a', label: 'Zone split' };
    const back = undone(recorded(EMPTY, 'a', 'Zone split', null), 'b')!;
    expect(recorded(back.history, 'a', 'Zone removed', null).future).toEqual([]);

    const open: History<string> = { past: [step], future: [step], open: 'zone-0-left' };
    expect(recorded(open, 'b', 'Left edge changed', 'zone-0-left')).toEqual({
      ...open,
      future: [],
    });
  });

  it('keeps the last 100 steps', () => {
    let history = EMPTY;
    for (let n = 0; n <= 100; n += 1) history = recorded(history, String(n), 'Zone split', null);
    expect(history.past).toHaveLength(100);
    expect(history.past[0]?.before).toBe('1');
    expect(recorded(history, '101', 'Zone split', null, 2).past.map((s) => s.before)).toEqual([
      '100',
      '101',
    ]);
  });

  it('undo then redo gives back the value and the steps', () => {
    let history = recorded(EMPTY, 'a', 'Zone split', null);
    history = recorded(history, 'b', 'Band resized', null);
    expect(undone(EMPTY, 'a')).toBeNull();
    expect(redone(history, 'c')).toBeNull();

    const back = undone(history, 'c')!;
    expect(back).toMatchObject({ value: 'b', label: 'Band resized' });
    const forward = redone(back.history, back.value)!;
    expect(forward).toEqual({ history, value: 'c', label: 'Band resized' });
  });

  it('two undos then two redos walk the same values back and forth', () => {
    const one = recorded(EMPTY, 'a', 'Zone split', null);
    const two = recorded(one, 'b', 'Band resized', null);
    const back = undone(two, 'c')!;
    const start = undone(back.history, back.value)!;
    expect(start).toMatchObject({ value: 'a', label: 'Zone split' });

    const again = redone(start.history, start.value)!;
    expect(again).toEqual({ history: back.history, value: 'b', label: 'Zone split' });
    expect(redone(again.history, again.value)).toEqual({
      history: two,
      value: 'c',
      label: 'Band resized',
    });
  });
});
